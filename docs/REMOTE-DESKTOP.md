# Remote desktop

## Control a computer from Station or Shuttle

1. On the Windows computer you want to reach, open **Remote desktop → Open Chrome Remote Desktop** in Station. For first-time setup, open [the access page](https://remotedesktop.google.com/access) in Chrome, sign in, install the host when prompted and choose a name and PIN. Keep the computer awake and online.
2. On another computer, choose the same action in Station. On a phone, use **More → Desktops → Open Chrome Remote Desktop** in Shuttle.
3. In Chrome Remote Desktop, sign in with the same Google account, select the computer and enter its PIN. You can control the whole desktop, including Station.
4. Disconnect in Chrome Remote Desktop when you finish. To revoke access, disable the computer on the access page.

For a single support session, choose **Remote desktop → Share or enter a code** in Station. The person sharing generates a one-time code and approves the person connecting. Only share with someone you trust. Choose **Stop sharing** to end access.

Station opens your default browser. Shuttle opens the Android client or a browser. Google handles sign-in, codes, PINs and the remote session. Closing the Station tab leaves the external session open. The [view-only companion](DESKTOP-VIEW-PROTOTYPE.md) and its monitor tokens are independent.

## Control Shuttle on Android from Station

Google supports phones as clients. Station uses [scrcpy](https://github.com/Genymobile/scrcpy) for the other direction. This requires a local, authorized Android connection. It gives the computer control of the entire phone. iPhone and iPad control is unavailable.

1. Install Shuttle on the phone. On Windows, install the 64-bit WinGet package for the current user with `winget install --exact --id Genymobile.scrcpy`. Station looks for version 4.1 or later.
2. Use a trusted computer with an [authorized USB or paired wireless debugging connection](https://developer.android.com/tools/adb#Enabling). Unlock the phone. For Wi-Fi, the phone must already be connected to the local Android Debug Bridge (ADB) server. Station does not pair devices or open network ports for remote access.
3. In Station, choose **Remote desktop → Find phone**. Check the phone name and connection, select **Control phone** and confirm the Windows prompt. If the selection expires or the phone changes, choose **Find phone** again.
4. Use Shuttle in the scrcpy window. Audio and automatic clipboard sync are disabled. Close that window to stop mirroring. To remove the computer's debugging access, revoke its authorization on Android.

Opening the tab never scans for phones. After discovery the shell gets display names, connection types and single-use choices that expire after one minute. The Windows host verifies the workspace, Shuttle installation and device connection before launching scrcpy. The phone's serial stays in the native tools.

See Google's [computer setup and support instructions](https://support.google.com/chrome/answer/1649523?co=GENIE.Platform%3DDesktop&hl=en), [Android instructions](https://support.google.com/chrome/answer/1649523?co=GENIE.Platform%3DAndroid&hl=en) and [iPhone and iPad instructions](https://support.google.com/chrome/answer/1649523?co=GENIE.Platform%3DiOS&hl=en).
