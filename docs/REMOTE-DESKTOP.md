# Remote desktop

## Control a computer from Station or Shuttle

1. On the computer you want to reach, open [Chrome Remote Desktop](https://remotedesktop.google.com/access). For first-time setup, follow Google's instructions in Chrome. Install the host when prompted and choose a name and PIN. Keep the computer awake and online.
2. In the native Parallax Chromium browser, choose **Remote desktop → Your computers** in the main menu. In the Windows workspace, choose **Remote desktop → View computers**. The page identifies its packaged browser. Check **Use another browser** to use an existing sign-in. If the package omits the browser, Station shows the external option directly. In Shuttle, choose **More → Desktops → Open Chrome Remote Desktop**.
3. Sign in with the same Google account, select the computer and enter its PIN. You can control the whole computer, including Station.
4. Disconnect in the session tab when you finish. To revoke access, disable the computer on the access page.

For a single support session, choose **Remote desktop → One-time support** in the native browser. In the Windows workspace choose **Share or enter a code** or **Support in default browser**. The person sharing generates a one-time code and approves the person connecting. Only share with someone you trust. Choose **Stop sharing** to end access.

## Where the session runs

The [Shchytok browser](https://github.com/Parallax-Web-Services/shchytok/tree/codex/parallax-chromium) opens a normal tab in the current window. The site handles sign-in, PINs and support codes. The [view-only companion](DESKTOP-VIEW-PROTOTYPE.md) uses separate monitor tokens.

The Windows workspace currently uses WebView2. [Google blocks sign-in in WebView2](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/browser-features#google-authentication). When the Windows package includes the full Parallax Chromium browser, Station opens a tab there using a separate browser profile for each workspace. Closing the workspace view leaves the session tab open. Without that package, an explicitly labeled action opens your default browser. If Station is your default for HTTPS, use **Choose another browser** or **Choose browser for support** and select a full browser in Windows. This keeps the session and Google sign-in out of WebView2.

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
