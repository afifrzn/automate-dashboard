import sqlite3
import subprocess
import os

DB_PATH = os.path.expanduser("~/automate-dashboard/data/dashboard.db")
if not os.path.exists(DB_PATH):
    print("No SQLite DB found, skipping row migration.")
    raise SystemExit(0)

conn = sqlite3.connect(DB_PATH)
c = conn.cursor()

tables = [r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").fetchall()]

def sql_lit(v):
    if v is None:
        return "NULL"
    if isinstance(v, (int, float)):
        return str(v)
    s = str(v)
    s = s.replace("\\", "\\\\").replace("'", "\\'").replace("\r", "\\r").replace("\n", "\\n").replace("\x00", "")
    return f"'{s}'"

sql_lines = ["SET FOREIGN_KEY_CHECKS=0;"]
migrated_counts = {}

for tbl in tables:
    cols = [r[1] for r in c.execute(f"PRAGMA table_info(`{tbl}`)").fetchall()]
    rows = c.execute(f"SELECT * FROM `{tbl}`").fetchall()
    migrated_counts[tbl] = len(rows)
    if not rows:
        continue
    col_list = ", ".join(f"`{col}`" for col in cols)
    for row in rows:
        vals = ", ".join(sql_lit(v) for v in row)
        sql_lines.append(f"INSERT IGNORE INTO `{tbl}` ({col_list}) VALUES ({vals});")

sql_lines.append("SET FOREIGN_KEY_CHECKS=1;")
sql_payload = "\n".join(sql_lines) + "\n"

proc = subprocess.run(
    ["mariadb", "-u", "automate", "-pautomate_pass", "automate_dashboard"],
    input=sql_payload,
    text=True,
    capture_output=True
)
if proc.returncode != 0:
    print("ERR:", proc.stderr)
    raise SystemExit(proc.returncode)

for tbl, cnt in sorted(migrated_counts.items()):
    if cnt > 0:
        print(f"Migrated {tbl}: {cnt} rows")
