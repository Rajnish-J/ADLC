"""Starts the service: `python -m app [--reload] [--host HOST]`.

Settings are checked first, so a bad one stops it with a message. The host defaults to localhost; the Docker image
passes `--host 0.0.0.0`.
"""

import argparse
import os
import sys

import uvicorn

from app.config import EnvError, load_config

HOST = "127.0.0.1"
PORT = 4100


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="python -m app", description="Starts the ADLC orchestrator.")
    parser.add_argument("--host", default=HOST, help=f"address to listen on (default {HOST})")
    parser.add_argument("--reload", action="store_true", help="restart when the code changes")
    return parser.parse_args(argv)


def main() -> None:
    args = parse_args(sys.argv[1:])
    try:
        config = load_config(os.environ)
    except EnvError as error:
        sys.exit(str(error))
    if config.not_configured:
        print(f"Not configured (optional): {', '.join(config.not_configured)}", flush=True)
    # psycopg cannot work with the event loop that uvicorn picks on Windows.
    loop = "asyncio:SelectorEventLoop" if sys.platform == "win32" else "auto"
    uvicorn.run("app.main:create_app", factory=True, host=args.host, port=PORT, reload=args.reload, loop=loop)


if __name__ == "__main__":
    main()
