#!/usr/bin/env python3
"""
RoU-Cartas — GitHub (mariolav/RoU-Cartas) & Docker Redeploy Helper

Save this file in: /Volume1/MNPpc/RoU-Cartas/deploy.py

Usage:
  python3 deploy.py init                       # First-time Git setup & push to GitHub
  python3 deploy.py push "Update message"      # Commit & push changes to GitHub
  python3 deploy.py redeploy                   # Copy files to Docker dir & rebuild
  python3 deploy.py all "Update message"       # Push to GitHub AND redeploy container
  python3 deploy.py pull-redeploy              # Pull latest from GitHub & rebuild
"""

import os
import shutil
import subprocess
import sys
from pathlib import Path

# --- Paths & Repository Configuration ---
SRC_DIR = Path("/Volume1/MNPpc/RoU-Cartas")
DOCKER_DIR = Path("/Volume1/public/docker/rou-cartas")
REPO_URL = "https://github.com/mariolav/RoU-Cartas.git"
BRANCH = "main"

DEPLOY_FILES = [
    "truco_uruguayo.html",
    "Dockerfile",
    "docker-compose.yml",
]


def run(cmd, cwd=None, check=True):
    """Run a shell command and stream its output."""
    print(f"$ {' '.join(cmd)}")
    return subprocess.run(cmd, cwd=cwd, check=check)


def check_dir(path: Path):
    if not path.is_dir():
        print(f"Error: Directory not found: {path}", file=sys.stderr)
        sys.exit(1)


def cmd_init():
    check_dir(SRC_DIR)
    print(f"==> Initializing Git repository in {SRC_DIR}...")
    run(["git", "init"], cwd=SRC_DIR)

    gitignore = SRC_DIR / ".gitignore"
    if not gitignore.exists():
        gitignore.write_text(".DS_Store\nThumbs.db\n*.log\n*.tmp\n", encoding="utf-8")

    run(["git", "add", "."], cwd=SRC_DIR)
    commit = run(
        ["git", "commit", "-m", "Initial commit: RoU-Cartas (Truco Uruguayo & Conga)"],
        cwd=SRC_DIR,
        check=False,
    )
    if commit.returncode != 0:
        print("Nothing new to commit.")

    run(["git", "branch", "-M", BRANCH], cwd=SRC_DIR)

    remote_check = subprocess.run(
        ["git", "remote", "get-url", "origin"],
        cwd=SRC_DIR,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    if remote_check.returncode == 0:
        run(["git", "remote", "set-url", "origin", REPO_URL], cwd=SRC_DIR)
    else:
        run(["git", "remote", "add", "origin", REPO_URL], cwd=SRC_DIR)

    print(f"==> Pushing to {REPO_URL} ({BRANCH})...")
    print("    (Make sure the empty repo 'RoU-Cartas' exists at https://github.com/mariolav)")
    run(["git", "push", "-u", "origin", BRANCH], cwd=SRC_DIR)
    print("==> Done! Repository is live on GitHub.")


def cmd_push(msg: str):
    check_dir(SRC_DIR)
    if not (SRC_DIR / ".git").is_dir():
        print(f"Error: Git is not initialized in {SRC_DIR}. Run 'python3 deploy.py init' first.", file=sys.stderr)
        sys.exit(1)

    print(f"==> Staging and committing changes in {SRC_DIR}...")
    run(["git", "add", "."], cwd=SRC_DIR)

    diff = subprocess.run(["git", "diff", "--cached", "--quiet"], cwd=SRC_DIR)
    if diff.returncode == 0:
        print("No changes to commit.")
    else:
        run(["git", "commit", "-m", msg], cwd=SRC_DIR)

    print(f"==> Pushing to origin/{BRANCH}...")
    run(["git", "push", "origin", BRANCH], cwd=SRC_DIR)
    print("==> GitHub updated!")


def cmd_redeploy():
    check_dir(SRC_DIR)
    check_dir(DOCKER_DIR)

    print(f"==> Syncing updated files from {SRC_DIR} -> {DOCKER_DIR}...")
    for filename in DEPLOY_FILES:
        src_file = SRC_DIR / filename
        dst_file = DOCKER_DIR / filename
        if src_file.is_file():
            shutil.copy2(src_file, dst_file)
            print(f"    Copied {filename}")
        else:
            print(f"Warning: {src_file} not found, skipping.", file=sys.stderr)

    print("==> Rebuilding and restarting RoU-Cartas container...")
    run(["docker", "compose", "up", "-d", "--build"], cwd=DOCKER_DIR)

    print("==> Cleaning up old dangling Docker images...")
    subprocess.run(
        ["docker", "image", "prune", "-f"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    print("==> RoU-Cartas redeployed! Open http://<TNAS-IP>:8188")


def cmd_pull_redeploy():
    check_dir(SRC_DIR)
    print(f"==> Pulling latest changes from GitHub ({BRANCH})...")
    run(["git", "pull", "origin", BRANCH], cwd=SRC_DIR)
    cmd_redeploy()


def main():
    action = sys.argv[1] if len(sys.argv) > 1 else ""
    msg = sys.argv[2] if len(sys.argv) > 2 else "Update RoU-Cartas"

    if action == "init":
        cmd_init()
    elif action == "push":
        cmd_push(msg)
    elif action == "redeploy":
        cmd_redeploy()
    elif action == "all":
        cmd_push(msg)
        cmd_redeploy()
    elif action == "pull-redeploy":
        cmd_pull_redeploy()
    else:
        print(__doc__.strip())
        sys.exit(1)


if __name__ == "__main__":
    main()