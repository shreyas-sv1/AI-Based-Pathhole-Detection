"""Local supervisor. Run with the Python interpreter that owns the AI dependencies."""
import argparse
import os
import secrets
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SERVER = ROOT / "server"
API, AI, UI = (SERVER / name for name in ("backend","ai-service","dashboard"))
children = []
parser = argparse.ArgumentParser()
parser.add_argument("--setup",action="store_true",help="Install locked Node packages and build the dashboard")
parser.add_argument("--check",action="store_true",help="Check service readiness and exit")
args = parser.parse_args()

def port_open(port):
    try:
        with socket.create_connection(("127.0.0.1",port), timeout=1):
            return True
    except OSError:
        return False

def alive():
    for proc in children:
        if proc.poll() is not None:
            raise SystemExit(f"{proc.args[0]} exited. Check its log above.")

def start(folder, *command, **options):
    proc = subprocess.Popen(command, cwd=folder, **options)
    children.append(proc)

def main():
    node, npm = shutil.which("node"), shutil.which("npm")
    if not node or not npm:
        raise SystemExit("Install Node.js 24 with npm first.")
    if args.setup:
        for folder in (API,UI):
            subprocess.run([npm,"ci","--no-audit","--no-fund"],cwd=folder,check=True)
        subprocess.run([npm,"run","build"],cwd=UI,check=True)
    if not (UI/"dist/index.html").exists() or not (API/"node_modules/express").exists():
        raise SystemExit("Run python run.py --setup first.")
    for port in (5000,8000,5173):
        if port_open(port):
            raise SystemExit(f"Port {port} is already in use. Stop the previous service first.")
    if not shutil.which("ffmpeg"):
        print("FFmpeg not found. Video may require a separate player.")
    if not os.getenv("MONGO_URI") and not port_open(27017):
        binary = shutil.which("mongod")
        if not binary:
            raise SystemExit("Start MongoDB on port 27017, add mongod to PATH or set MONGO_URI.")
        data=ROOT/".local-mongo"
        data.mkdir(exist_ok=True)
        cmd=[binary,"--dbpath",str(data),"--bind_ip","127.0.0.1","--logpath",str(data/"mongo.log"),"--logappend"]
        if os.name!="nt":
            cmd.append("--nounixsocket")
        start(ROOT,*cmd)
        for _ in range(60):
            alive()
            if port_open(27017):
                break
            time.sleep(.5)
    admin = os.getenv("ADMIN_API_KEY") or secrets.token_urlsafe(28)
    key = secrets.token_urlsafe(36)
    env = dict(os.environ, NODE_ENV="development",AI_API_KEY=key)
    api_env = dict(env, ADMIN_API_KEY=admin, JWT_SECRET=secrets.token_urlsafe(36),
        AI_API_URL="http://127.0.0.1:8000", HOST="127.0.0.1",PORT="5000",
        ALLOWED_ORIGINS="http://127.0.0.1:5173,http://localhost:5173",
        MONGO_URI=os.getenv("MONGO_URI") or "mongodb://127.0.0.1:27017/smartroad")
    for secret in ("MONGO_URI","ADMIN_API_KEY","JWT_SECRET"):
        env.pop(secret,None)
    start(AI,sys.executable,"-m","uvicorn","main:app","--host","127.0.0.1","--port","8000",env=env)
    start(API,node,"server.js",env=api_env)
    start(UI,node,"node_modules/vite/bin/vite.js","preview","--host","127.0.0.1","--port","5173","--strictPort")
    for _ in range(120):
        alive()
        try:
            for url in ("http://127.0.0.1:5000/api/health","http://127.0.0.1:5173/"):
                with urllib.request.urlopen(url,timeout=3) as response:
                    response.read()
            break
        except OSError:
            time.sleep(1)
    else:
        raise SystemExit("Startup timed out. Check MongoDB, weights and Python dependencies.")
    print("Ready at http://127.0.0.1:5173",flush=True)
    if args.check:
        return
    if not os.getenv("ADMIN_API_KEY"):
        print("Private admin key for this session:",admin,flush=True)
    while True:
        alive()
        time.sleep(1)

if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("Stopping services.")
    finally:
        for child in reversed(children):
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(20)
                except subprocess.TimeoutExpired:
                    child.kill()
