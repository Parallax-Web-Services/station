"""Worker-side transport for installations predating the update command.

Station receives only an exit category and the two code files. The installed
worker owns connection validation and the authenticated client throughout.
"""
from pathlib import Path
import sys


def fetch():
    root = Path.cwd()
    sys.path.insert(0, str(root))
    from unravel_worker.remote_instrument import API, Connection, RemoteInstrumentWorker

    with (root / "connection.json").open("rb") as stream:
        private = stream.read(16385)
    if len(private) > 16384:
        return 4
    config = Connection.model_validate_json(private)
    worker = RemoteInstrumentWorker(None, config)
    with worker.client as client:
        with client.stream("POST", config.origin + API + "update",
                           json={"worker_id": config.worker_id, "release": "station-kontakt-1"},
                           headers=worker.headers, follow_redirects=False, timeout=15) as response:
            if response.status_code in (401, 403):
                return 3
            if response.status_code == 409:
                return 5
            if response.status_code != 200:
                return 2
            size = 0
            with Path(__file__).with_name("package.json").open("xb") as package:
                for chunk in response.iter_bytes(8192):
                    size += len(chunk)
                    if size > 131072:
                        return 2
                    package.write(chunk)
    return 0


if __name__ == "__main__":
    try:
        result = fetch()
    except Exception:
        result = 2
    sys.exit(result)
