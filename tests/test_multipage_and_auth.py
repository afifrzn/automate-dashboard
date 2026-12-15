import http.client
import json
import os
import sys
import threading
import unittest
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from backend.database import get_connection, init_db
from backend.server import AppRequestHandler


class TestMultipageAndAuth(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        init_db()
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), AppRequestHandler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def _request(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        hdrs = dict(headers or {})
        payload = None
        if body is not None:
            payload = json.dumps(body)
            hdrs.setdefault("Content-Type", "application/json")
        conn.request(method, path, body=payload, headers=hdrs)
        resp = conn.getresponse()
        raw = resp.read().decode("utf-8", errors="replace")
        conn.close()
        return resp.status, dict(resp.getheaders()), raw

    def test_multipage_html_and_js_routes(self):
        pages = [
            ("/runs.html", "view-runs", "js/runs.js"),
            ("/courses.html", "view-courses", "js/courses.js"),
            ("/vms.html", "view-vms", "js/vms.js"),
            ("/reports.html", "view-reports", "js/reports.js"),
        ]
        for route, expected_section, expected_script in pages:
            status, _, html = self._request("GET", route)
            self.assertEqual(status, 200, f"{route} failed")
            self.assertIn(f'id="{expected_section}"', html)
            self.assertIn("js/shared.js", html)
            self.assertIn(expected_script, html)
            self.assertNotIn("app.js", html)

        for js_path in [
            "/js/shared.js",
            "/js/runs.js",
            "/js/courses.js",
            "/js/vms.js",
            "/js/reports.js",
        ]:
            status, headers, _ = self._request("GET", js_path)
            self.assertEqual(status, 200, f"{js_path} missing")
            self.assertIn("javascript", headers.get("Content-Type", "").lower())

    def test_http_login_me_logout_flow(self):
        # Invalid login returns 401
        status, _, raw = self._request(
            "POST", "/api/v1/auth/login", {"username": "admin", "password": "wrong"}
        )
        self.assertEqual(status, 401)

        # Valid login returns 200 and session token
        status, headers, raw = self._request(
            "POST", "/api/v1/auth/login", {"username": "admin", "password": "admin123"}
        )
        self.assertEqual(status, 200)
        data = json.loads(raw)
        self.assertEqual(data["status"], "ok")
        token = data["token"]
        self.assertTrue(token)
        self.assertIn("dashboard_session=", headers.get("Set-Cookie", ""))

        # GET /auth/me with Bearer token succeeds
        status, _, raw = self._request(
            "GET", "/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"}
        )
        self.assertEqual(status, 200)
        me = json.loads(raw)
        self.assertTrue(me["authenticated"])
        self.assertEqual(me["user"]["username"], "admin")

        # Logout invalidates token
        status, _, _ = self._request(
            "POST", "/api/v1/auth/logout", headers={"Authorization": f"Bearer {token}"}
        )
        self.assertEqual(status, 200)

        status, _, _ = self._request(
            "GET", "/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"}
        )
        self.assertEqual(status, 401)

    def test_course_edit_and_delete(self):
        admin_headers = {"X-User-Role": "Admin", "X-User-Id": "admin"}
        conn = get_connection()
        c = conn.cursor()
        c.execute("DELETE FROM courses WHERE slug IN ('temp-edit-course', 'renamed-temp-course')")
        c.execute(
            "INSERT INTO courses (id, slug, title, default_language) VALUES (?, ?, ?, ?)",
            ("temp-edit-course", "temp-edit-course", "Temp Edit Course", "id"),
        )
        conn.commit()
        conn.close()

        # Edit course title and slug
        status, _, raw = self._request(
            "PUT",
            "/api/v1/courses/temp-edit-course",
            {"title": "Renamed Course", "slug": "renamed-temp-course", "default_language": "en"},
            headers=admin_headers,
        )
        self.assertEqual(status, 200, raw)
        updated = json.loads(raw)
        self.assertEqual(updated["status"], "updated")
        self.assertEqual(updated["course"]["slug"], "renamed-temp-course")
        self.assertEqual(updated["course"]["title"], "Renamed Course")
        self.assertEqual(updated["course"]["default_language"], "en")

        # Delete renamed course
        status, _, raw = self._request(
            "DELETE", "/api/v1/courses/renamed-temp-course", headers=admin_headers
        )
        self.assertEqual(status, 200, raw)

        # Confirm course is gone
        status, _, _ = self._request("GET", "/api/v1/courses/renamed-temp-course")
        self.assertEqual(status, 404)

    def test_vm_edit_preserves_blank_password(self):
        admin_headers = {"X-User-Role": "Admin", "X-User-Id": "admin"}
        status, _, raw = self._request(
            "POST",
            "/api/v1/targets",
            {
                "name": "Test VM Temp",
                "host": "10.0.0.50",
                "port": 22,
                "username": "nusa",
                "password": "secret-vm-password",
                "modifiable": True,
            },
            headers=admin_headers,
        )
        self.assertIn(status, (200, 201), raw)
        created = json.loads(raw)
        target_id = created["id"]

        # Edit host without sending password -> should succeed without wiping password
        status, _, raw = self._request(
            "PUT",
            f"/api/v1/targets/{target_id}",
            {
                "name": "Test VM Updated",
                "host": "10.0.0.51",
                "port": 2222,
                "username": "nusa",
                "password": "",
                "modifiable": True,
            },
            headers=admin_headers,
        )
        self.assertEqual(status, 200, raw)
        updated = json.loads(raw)
        self.assertEqual(updated["status"], "updated")
        self.assertEqual(updated["target"]["name"], "Test VM Updated")
        self.assertEqual(updated["target"]["host"], "10.0.0.51")
        self.assertEqual(updated["target"]["password"], "secret-vm-password")

        # Cleanup
        status, _, _ = self._request(
            "DELETE", f"/api/v1/targets/{target_id}", headers=admin_headers
        )
        self.assertEqual(status, 200)

    def test_vm_nusactl_login_endpoint(self):
        from unittest.mock import patch

        admin_headers = {"X-User-Role": "Admin", "X-User-Id": "admin"}
        status, _, raw = self._request(
            "POST",
            "/api/v1/targets",
            {
                "name": "Nusactl Test VM",
                "host": "10.0.0.60",
                "port": 22,
                "user": "nusa",
                "password": "ssh-password",
                "nusactl_username": "student1",
                "nusactl_password": "nusa-secret-password",
                "modifiable": True,
            },
            headers=admin_headers,
        )
        self.assertIn(status, (200, 201), raw)
        target_id = json.loads(raw)["id"]

        with patch("backend.server.test_nusactl_login") as mock_login:
            mock_login.return_value = {
                "status": "ok",
                "exit_code": 0,
                "message": "nusactl login succeeded for 'student1'.",
                "output": "Login successful",
            }
            status, _, raw = self._request(
                "POST",
                "/api/v1/targets/test-nusactl-login",
                {"target_id": target_id},
                headers=admin_headers,
            )
            self.assertEqual(status, 200, raw)
            resp = json.loads(raw)
            self.assertEqual(resp["status"], "ok")
            mock_login.assert_called_once()
            _, kwargs = mock_login.call_args
            self.assertEqual(kwargs["nusactl_username"], "student1")
            self.assertEqual(kwargs["nusactl_password"], "nusa-secret-password")

        self._request("DELETE", f"/api/v1/targets/{target_id}", headers=admin_headers)

    def test_nusactl_login_detects_wrong_credentials_even_on_exit_zero(self):
        from unittest.mock import MagicMock, patch
        from backend.run_engine import test_nusactl_login

        chunks = [
            b"[-] Login to ADINUSA\r\nUsername: ",
            b"Password: \r\n\x1b[31m[!] Wrong password or username\x1b[0m\r\n",
        ]
        mock_chan = MagicMock()
        mock_chan.recv_ready.side_effect = lambda: len(chunks) > 0
        mock_chan.recv.side_effect = lambda n: chunks.pop(0)
        mock_chan.exit_status_ready.return_value = True
        mock_chan.recv_exit_status.return_value = 0

        mock_stdout = MagicMock()
        mock_stdout.channel = mock_chan

        with patch("backend.run_engine.paramiko.SSHClient") as mock_ssh_cls:
            mock_ssh = mock_ssh_cls.return_value
            mock_ssh.exec_command.return_value = (MagicMock(), mock_stdout, MagicMock())
            res = test_nusactl_login(
                host="10.0.0.60",
                port=22,
                user="nusa",
                password="ssh-password",
                nusactl_username="student1",
                nusactl_password="wrong-password",
            )
            self.assertEqual(res["status"], "error")
            self.assertIn("[SSH] Connected to nusa@10.0.0.60:22", res["output"])
            self.assertIn("Wrong password or username", res["output"])
            self.assertNotIn("wrong-password", res["output"])
            mock_chan.sendall.assert_any_call(b"student1\n")
            mock_chan.sendall.assert_any_call(b"wrong-password\n")

    def test_execute_remote_ssh_injects_sudo_askpass(self):
        from unittest.mock import MagicMock, patch
        from backend.run_engine import execute_remote_ssh

        target = {
            "host": "10.0.0.60",
            "port": 22,
            "user": "nusa",
            "password": "ssh-password",
        }
        mock_stdout = MagicMock()
        mock_stdout.read.return_value = b"ok\n"
        mock_stdout.channel.recv_exit_status.return_value = 0
        mock_stderr = MagicMock()
        mock_stderr.read.return_value = b""

        with patch("backend.run_engine.paramiko.SSHClient") as mock_ssh_cls:
            mock_ssh = mock_ssh_cls.return_value
            mock_ssh.exec_command.return_value = (MagicMock(), mock_stdout, mock_stderr)
            code, _, _ = execute_remote_ssh(target, "sudo apt update", timeout_sec=180)
            self.assertEqual(code, 0)
            sent_cmd = mock_ssh.exec_command.call_args[0][0]
            self.assertIn("SUDO_ASKPASS", sent_cmd)
            self.assertIn("sudo -A", sent_cmd)
            self.assertIn("export -f sudo", sent_cmd)


if __name__ == "__main__":
    unittest.main()
