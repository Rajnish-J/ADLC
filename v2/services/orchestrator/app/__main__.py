"""Starts the service: `python -m app [--reload]`. Settings are checked first, so a bad one stops it with a message."""

import os
import sys

import uvicorn

from app.config import EnvError, load_config

HOST = "127.0.0.1"
PORT = 4100


def main() -> None:
    try:
        config = load_config(os.environ)
    except EnvError as error:
        sys.exit(str(error))
    if config.not_configured:
        print(f"Not configured (optional): {', '.join(config.not_configured)}", flush=True)
    uvicorn.run("app.main:create_app", factory=True, host=HOST, port=PORT, reload="--reload" in sys.argv[1:])


if __name__ == "__main__":
    main()
