# Kontakt on Windows

Open **Unravel → Kontakt** in the Apps section of Station. Home also shows the
installed worker. **Start** connects it to Unravel. Wait for **Connected**,
then choose **Check now** in Studio. Select presets and MIDI tracks, queue
renders and add the audio in Studio. Keep the PC awake during rendering.

The first successful lease confirms the connection. Station uses the machine
name returned with that lease, or **Kontakt on this PC** when unavailable.
A quiet worker can stay connected. During an outage the same worker retries.
Station keeps the most recent failure visible and leaves retries after a crash
to the user. Expand **Details and recent events** for fixed status codes and
UTC times. **Copy diagnostics** omits the machine name and raw worker output.

## Installation and upgrades

- **Set up Kontakt** opens the [operator instructions](https://gitlab.com/ThetaLabs/unravel/-/blob/cc892f8e6006ee5cbbfda1d7e0df1a9d3a4bffdd/docs/private-instrument-worker.md).
  GitLab access may be required. The default is the per-user Unravel
  InstrumentWorker installation. **Locate installation** opens a native
  folder picker. Only confirm a private installation you trust.
- **Running outside Station** means Station cannot control that copy. Let it
  finish the current render, stop it from its original launcher or Station
  instance, then choose **Check again**. If the owner is uncertain, stop here
  and ask the person who installed it to check.
- For an older worker, choose **Update worker** once. Station obtains and
  verifies the package automatically. Choose **Start** once it says **Updated**.
  The updater saves the previous code and launcher,
  retains enrollment and preset data, and leaves the replay journal alone.
  See the linked operator instructions for rollback.
- A persistent file lock is normal. Never remove it. An empty legacy directory
  needs additional verification. Finish all jobs and stop standalone workers.
  Choose **Update worker** and confirm removal when prompted. Station holds
  the directory open while you decide. If another Python process prevents
  verification, wait for it to finish and retry. Leave unknown contents, links
  and storage issues to your operator.

## How updates are delivered

Station can use a private package included at build time. An authorized packager
can run Unravel’s `services/audio-worker/package_station_update.py` with the
output path `artifacts/kontakt-worker.json` in this checkout before publishing.
Keep that file and the resulting distribution private. Public builds omit it.

Without a bundled package, Station runs the installed worker’s connection model
and HTTPS client in the worker environment to request the release from its
enrolled Unravel server. This requires the matching server update. The read
has no effect on queue or presence. Only the fixed updater and worker files
can be installed, and both must match the SHA-256 digests pinned in Station.
A failed verification never falls back to a different release. Update does
not start a worker, enable autostart, or access Studio in a browser.

## Operation and testing

**Start with Station** is off by default. Each Windows user opts in per
installation. A URL launch, Router Debug, smoke tests and detached windows
cannot trigger automatic startup. The local shell only accepts fixed commands
with empty parameters. Links and installation choices are handled natively.

One manager tracks a process handle and holds a per-user file handle. The
worker also takes an OS lock for the enrolled identity. Stop, restart and
last-window close normally drain the current job. During a render, a native
dialog offers to wait, interrupt or cancel. Restart waits for a clean exit.
Each launch has a new stop path. Standalone Start and Stop scripts keep their
own signal and cannot stop a Station-owned worker.

Run these checks from a Windows checkout with the standard Station prerequisites.

```powershell
npm ci
npm run check:source
npm run build:shell
dotnet run --project tests/Kontakt -c Release
.\windows\build.ps1 -SmokeTest
```

The console test uses disposable folders and a fake worker executable. The
native checks exercise remote WebView and frame isolation without a manager.
The [connected](connected.png) and [recovery](recovery.png) screenshots show
the packaged shell using synthetic status data.

For hardware acceptance use an isolated Studio database, test enrollment,
private work root and approved preset. Queue a short original MIDI clip while
offline. Start the worker, refresh Studio and verify **Online**, one journal
entry, one completed job, a non-silent stereo WAV, and editable MIDI after
save and reload. Keep production jobs and enrollment separate.
