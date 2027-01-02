# Remote desktop

## Forward a terminal to Shuttle

1. Sign in to Station and Shuttle with the same Parallax account. Stop desktop sharing on this PC if it is active.
2. Open **Terminal** in Station. Select the terminal running Codex or another CLI and choose **Forward to Shuttle**. Check the shell and process ID in Windows before confirming. Keep the terminal open and Windows unlocked.
3. In Shuttle, tap **Stations → Connect → Open terminal** for the PC. In the Terminal tab on the PC, choose **Allow once** or **Trust until forwarding stops**. Confirm the request in Windows. Only approve a request you initiated.
4. Use **Send** to submit one line, or tap a key to send it immediately. **Grid** preserves the original terminal layout. **Wrap** fits the text to your phone.
5. Tap **+** in Shuttle to open another Station. Switch tabs without reconnecting. Output continues on inactive tabs and only the selected tab accepts input. **Disconnect** ends just that connection and leaves the shell running on the PC.

An approved phone can see the terminal and run commands with the shell user's permissions, even after a CLI exits. Do not enter secrets in a forwarded terminal. **Revoke trust** disconnects the viewer and clears trusted devices. **Stop forwarding**, locking Windows, changing workspaces, restarting the shell or closing it ends forwarding. Backgrounding Shuttle disconnects the phone. Signaling sessions expire after one hour.

Each Station forwards one selected terminal at a time. Selecting a different local tab leaves the original terminal bound. Forwarding uses a data-only WebRTC connection with independent approval. Slipstream exchanges temporary connection details. No monitor, microphone, desktop input or clipboard channel is requested. The initial snapshot excludes scrollback. This works with shells running in Station. It cannot attach to an unrelated Windows Terminal window or a Claude Desktop conversation.

## Share your Windows PC with Shuttle or Station

1. Sign in to the same Parallax account on both devices. Older connections may need to reconnect once to enable shared sign-in.
2. On Windows, open **Remote desktop → Enable sharing**. Confirm availability locally and keep the tab open. The floating Station window always offers **Stop sharing**.
3. In Shuttle, open **Stations**, select your PC and tap **Connect**. In Station use **Remote desktop → View computers**. Select the online PC and request viewing or keyboard and mouse control.
4. Check the device and access level in the Windows prompt. Only approve requests you initiated. Choose **Allow once** or choose **Trust for viewing** or **Trust for control**. Trust for control also allows viewing. Going from viewing to control needs a new decision. Browser viewers always require approval.
5. **Disconnect** ends this session. **Stop sharing**, locking Windows, closing the tab or changing workspaces ends sharing. A disconnected PC may appear online for up to 24 seconds. When you enable sharing again, the same trusted device can reconnect without another prompt.

Windows Credential Manager stores saved desktop permissions for this workspace and PC registration. A fresh sign-in on the phone has a new device identity. Names alone never grant access. **Remote desktop → Revoke trust** clears all saved desktop permissions for this workspace on this PC and ends the active desktop session. You can also revoke trust while sharing is off. Terminal forwarding has its own approvals.

Shuttle 0.21.2 waits for Windows to confirm control before it sends touches or keystrokes. If the screen appears but control never starts, check that you opened the updated Station build. After an input rejection or a brief interruption the video can stay open in view-only mode. Tap **Retry control** to request a fresh connection in the same tab. Station releases held keys and buttons and Shuttle discards pending input.

The host shares the primary display at up to 1440 pixels wide. The optional control channel accepts sequenced pointer and keyboard events. Control leases expire after five seconds without renewal. A display change or loss of the signaling heartbeat stops sharing. Sessions last up to one hour. This preview does not wake a sleeping PC or unlock Windows.

The account service handles presence and temporary signaling. WebRTC carries screen and input over a direct connection or the Parallax TURN relay, using short-lived credentials. The browser tests use synthetic frames and an input recorder. Physical keyboard and pointer delivery from a phone still needs an attended device check.

## Share a window from a browser

1. Open **Remote desktop → View computers**. Station opens the account page in a workspace tab, including when external browsing is selected. In Parallax Chromium, choose **Remote desktop → Your computers**.
2. On each computer, use the same Parallax account, choose a recognizable name and click **Add computer**. Keep the page open on the computer that will share its screen.
3. On the viewing computer, choose **Request screen** next to the online computer. On the sharing computer, approve only your own request, choose **Choose a screen**, and select a screen or window in the browser picker.
4. Choose **Disconnect** on either computer to stop. **Remove** unlinks that browser profile from your account. Closing the page ends sharing and the computer goes offline after its presence expires.

Browser-hosted sharing is view-only. The account service stores the computer name and a hash of the browser registration. An expired browser registration can be removed from the list.

## Google and Android options

For an existing Google setup, choose **Open Google Remote Desktop** under **Other connections**. For a one-time support session, choose **Share or enter a code**. These separate Google services open [access](https://remotedesktop.google.com/access) or [support](https://remotedesktop.google.com/support) in the packaged browser or in the external browser you select. Follow Google's setup instructions and approve only people you trust. In Shuttle, choose **More → Desktops → Open Chrome Remote Desktop**.

Google sign-in uses a full browser. The packaged browser uses its own profile per workspace. If Station is your default for HTTPS, **Choose another browser** opens the Windows picker. The [view-only companion](DESKTOP-VIEW-PROTOTYPE.md) remains a separate optional tool.

## Package the full browser on Windows

Build the [Parallax Chromium fork for Windows](https://github.com/Parallax-Web-Services/shchytok/blob/codex/parallax-chromium/parallax/README.md#windows-x64-browser-for-station). Use its printed `Chrome-bin` directory, including the complete version subdirectory, as `$browser` below. From a Station checkout with its shell built, choose a fresh output directory:

```powershell
.\windows\build.ps1 -OutputDirectory D:\StationPackage\app -BrowserDirectory $browser -SmokeTest
```

Build from reviewed source or verify the signed input before packaging. The packager checks the product, company, version, libraries and locale, rejects linked files and publishes the browser directory together. These checks detect packaging mistakes. They do not establish who built a binary. The browser lives at `Browser\chrome.exe` alongside `Parallax.Station.exe`. Station never searches PATH, imports a personal browser profile, opens a debugging port or disables the browser sandbox. Keep the browser updated with Station. Check the security baseline and applicable licenses before distribution.

Use a local NTFS destination. The package sets [Chromium’s AppContainer permissions](https://chromium.googlesource.com/chromium/src/+/main/docs/design/sandbox.md) on the `Browser` directory. This gives the two Chromium install capabilities read and execute access to the runtime. It leaves Station, worker files, and browser profiles outside the grant. If you move the app with a tool that drops Windows permissions, package it again at its destination and run the smoke test there.

### Development preview

A [separate development package](remote-desktop-preview.png) can test the same integration with the [Chromium project's Windows snapshot](https://www.chromium.org/getting-involved/download-chromium/). It is labeled **Chromium preview** and uses its own workspace profiles. This snapshot does not contain the Parallax menu or an automatic updater. Keep personal accounts and real sessions in a maintained browser using **Use another browser** while evaluating it.

```powershell
.\windows\build.ps1 -OutputDirectory D:\StationTest\app -ChromiumPreview -SmokeTest
```

`-ChromiumPreview` downloads the immutable generation in `windows/chromium-preview.json`. Add `-ChromiumArchive <path>` to use a cached archive. The build checks SHA-256 before extracting, excludes installer, elevation and test tools, and embeds the expected executable pin only in the development build. Regular builds exclude the preview pin. Omitting both browser options produces a shell-only build in a fresh directory.

With a browser packaged, `-SmokeTest` runs that executable against a local marker page in a disposable profile and checks the rendered pixels. It also checks both fixed Remote Desktop URLs, the external choice, workspace scope and profile separation with intercepted launches. A real account, second host and authorized interactive session are separate acceptance checks.


## Shuttles in Station

Open **Shuttles** from the sidebar, the Remote desktop page or the `/shuttles` command. **Account sign-ins** shows the platform and local time of the last activity or initial sign-in for each current Shuttle session on your Parallax account. Choose **Refresh** to update the list. A phone can have several sessions, and a sign-in alone says nothing about whether it is online or available for control.

Signing out in Shuttle revokes the corresponding session when the account service is reachable. Station reads sign-in history separately from local Android access. Viewing the list never starts discovery or mirroring.

## Control Shuttle on Android from Station

Google supports phones as clients. Station uses [scrcpy](https://github.com/Genymobile/scrcpy) for the other direction. This requires a local, authorized Android connection. It gives the computer control of the entire phone. iPhone and iPad control is unavailable.

1. Install Shuttle on the phone. On Windows, install the 64-bit WinGet package for the current user with `winget install --exact --id Genymobile.scrcpy`. Station looks for version 4.1 or later.
2. Use a trusted computer with an [authorized USB or paired wireless debugging connection](https://developer.android.com/tools/adb#Enabling). Unlock the phone. For Wi-Fi, the phone must already be connected to the local Android Debug Bridge (ADB) server. Station does not pair devices or open network ports for remote access.
3. In Station, choose **Shuttles → Find phone**. Check the phone name and connection, select **Control phone** and confirm the Windows prompt. If the selection expires or the phone changes, choose **Find phone** again.
4. Use Shuttle in the scrcpy window. Audio and automatic clipboard sync are disabled. Close that window to stop mirroring. To remove the computer's debugging access, revoke its authorization on Android.

Opening the tab never scans for phones. After discovery the shell gets display names, connection types and single-use choices that expire after one minute. The Windows host verifies the workspace, Shuttle installation and device connection before launching scrcpy. The phone's serial stays in the native tools.

See Google's [computer setup and support instructions](https://support.google.com/chrome/answer/1649523?co=GENIE.Platform%3DDesktop&hl=en), [Android instructions](https://support.google.com/chrome/answer/1649523?co=GENIE.Platform%3DAndroid&hl=en) and [iPhone and iPad instructions](https://support.google.com/chrome/answer/1649523?co=GENIE.Platform%3DiOS&hl=en).
