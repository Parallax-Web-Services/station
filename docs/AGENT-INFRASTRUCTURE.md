# Agent capacity in Station

Open **Infrastructure → Agents** with a connected workspace. The workspace report and the selected Slipstream workstream use independent connections. Reading either one reserves no slots.

## Workspace capacity

1. On Pulsar, configure a dedicated `PULSAR_STATION_READ_TOKEN` for the documentary workspace. Use a random secret of 32–512 characters without whitespace. Keep it separate from every service and render credential.
2. Choose **Access**. Confirm the account, workspace origin and team in the native window. Save the Station read token in Windows Credential Manager. **Disconnect** removes that workspace's stored token. Rotating the secret on Pulsar invalidates it across devices.
3. Use **Refresh** to read the latest report. Station expires a report 30 seconds after observation. A missing worker observation means capacity is unknown. Select an edit and version in Pulsar for an exact private review check.

The Windows client rechecks Slipstream membership and sends the read token only to `https://pulsar.parallax.link/api/v1/station/infrastructure`. It checks the account and team returned by Pulsar. The web shell receives a summary of Holo, embedded and standalone Tapestry, the authorized Unravel instrument and Pulsar review dependencies. It never receives the token, a render lease, the performance or private audio.

## Workstream placement

Select a Slipstream workstream and use **Check placement** to inspect its home, model, eligible workers or the current blocker. This uses the existing Slipstream session and requires `GET workstreams/{id}/agent/placement` on that deployment. An unavailable endpoint affects only this lookup. A candidate represents observed eligibility. Only a worker claim establishes execution.

## Expired membership

A request to refresh Nexus membership in Pulsar or standalone Tapestry refers to that product's signed-in workspace. Refresh it there, then choose **Refresh** in Station. Each host can use a dedicated Nexus membership check for unattended operation. Keep those service credentials on their respective servers. Station only needs its workspace read token.
