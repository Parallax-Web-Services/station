# Remote desktop

## Share a screen with your Parallax account

1. Open **Remote desktop → View computers**. Station opens the account page in a workspace tab, including when external browsing is selected. In Parallax Chromium, choose **Remote desktop → Your computers**.
2. On each computer, use the same Parallax account, choose a recognizable name and click **Add computer**. Keep the page open on the computer that will share its screen.
3. On the viewing computer, choose **Request screen** next to the online computer. On the sharing computer, approve only your own request, choose **Choose a screen**, and select a screen or window in the browser picker.
4. Choose **Disconnect** on either computer to stop. **Remove** unlinks that browser profile from your account. Closing the page ends sharing and the computer goes offline after its presence expires.

Sharing is view-only. Both computers must be able to establish a direct WebRTC connection. The service stores the computer name and browser registration and exchanges temporary connection descriptions. It receives no screen frames. A remote request expires after 90 seconds and an approved session lasts up to one hour. No unattended access is enabled.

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


## Control Shuttle on Android from Station

Google supports phones as clients. Station uses [scrcpy](https://github.com/Genymobile/scrcpy) for the other direction. This requires a local, authorized Android connection. It gives the computer control of the entire phone. iPhone and iPad control is unavailable.

1. Install Shuttle on the phone. On Windows, install the 64-bit WinGet package for the current user with `winget install --exact --id Genymobile.scrcpy`. Station looks for version 4.1 or later.
2. Use a trusted computer with an [authorized USB or paired wireless debugging connection](https://developer.android.com/tools/adb#Enabling). Unlock the phone. For Wi-Fi, the phone must already be connected to the local Android Debug Bridge (ADB) server. Station does not pair devices or open network ports for remote access.
3. In Station, choose **Remote desktop → Find phone**. Check the phone name and connection, select **Control phone** and confirm the Windows prompt. If the selection expires or the phone changes, choose **Find phone** again.
4. Use Shuttle in the scrcpy window. Audio and automatic clipboard sync are disabled. Close that window to stop mirroring. To remove the computer's debugging access, revoke its authorization on Android.

Opening the tab never scans for phones. After discovery the shell gets display names, connection types and single-use choices that expire after one minute. The Windows host verifies the workspace, Shuttle installation and device connection before launching scrcpy. The phone's serial stays in the native tools.

See Google's [computer setup and support instructions](https://support.google.com/chrome/answer/1649523?co=GENIE.Platform%3DDesktop&hl=en), [Android instructions](https://support.google.com/chrome/answer/1649523?co=GENIE.Platform%3DAndroid&hl=en) and [iPhone and iPad instructions](https://support.google.com/chrome/answer/1649523?co=GENIE.Platform%3DiOS&hl=en).
