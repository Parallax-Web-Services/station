using System.Diagnostics;
using System.Text.Json;
using Parallax.Station;

// Copy this console app's apphost into a disposable venv to exercise actual
// Windows process handles, argument splitting, pipe draining and file sharing.
if (args.Length != 0) return await Fake(args);
var temp = Directory.CreateTempSubdirectory("Station Kontakt tests ");
var settings = Path.Combine(temp.FullName, "settings");
var root = Path.Combine(temp.FullName, "worker with spaces");
string At(string name) => Path.Combine(root, name);
string mode = "clear";
string Probe(string _) => mode;
var version = KontaktInstallation.Hash("fixture");
KontaktWorker New() => new(settings, root, Probe, version);
var worker = New();
var second = New();
try
{
    Assert((await worker.Act("startup")).State == "missing", "clean install");
    Fixture(root);
    Assert((await worker.Act("check")).State == "configuration", "missing enrollment");
    File.WriteAllText(At("connection.json"), "fake-secret");
    File.WriteAllText(At("stop.request"), "external");
    Assert((await worker.Act("startup")).State == "stopped", "opt in only");
    Assert((await worker.Act("update")).State=="package", "tampered automatic update refused");
    Assert(File.ReadAllText(At("unravel_worker/remote_instrument.py"))=="fixture", "bad package changed nothing");
    Assert(!File.Exists(At("leases")), "update does not lease work");
    mode = "uncertain";
    Assert((await worker.Act("start")).State == "uncertain", "cannot prove idle");
    mode = "outside";
    Assert((await worker.Act("start")).State == "outside", "external");
    await worker.Act("stop");
    Assert(!File.Exists(At("leases")), "no external takeover");
    mode = "clear";

    using (var manual = Process.Start(KontaktInstallation.Invocation(root,"-u","-m","unravel_worker.remote_instrument",
        "--host","host.json","--connection","connection.json","--stop-file","manual.stop"))!)
    {
        try
        {
            await Until(() => File.Exists(At("leases")), "manual launch");
            Assert(KontaktInstallation.Inventory(root)=="outside", "real Windows process inventory");
            Assert(await Task.Run(() => KontaktInstallation.Inventory(root))=="outside", "second inventory");
            var observer = new KontaktWorker(settings,root,KontaktInstallation.Inventory,version);
            var manualStatus = await observer.Act("start");
            Assert(manualStatus.State=="outside", "manual owner " + manualStatus.State);
            await observer.Act("stop");
            Assert(!manual.HasExited && !File.Exists(At("manual.stop")), "manual unaffected");
        }
        finally
        {
            File.WriteAllText(At("manual.stop"),"fixture");
            await manual.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(10));
        }
    }
    var alternate = Path.Combine(temp.FullName, "another installation");
    Fixture(alternate);
    File.WriteAllText(Path.Combine(alternate,"connection.json"),"fixture");
    await worker.Act("enable");
    Assert(!(await worker.Act("locate",alternate)).Automatic, "per installation");
    Assert((await second.Act("start")).State=="changed", "stale installation cannot launch");
    Assert((await worker.Act("locate",root)).Automatic, "saved setting");
    worker = New();
    await worker.Act("startup");
    await Until(() => worker.Status().State == "connected","autostart");
    await Task.WhenAll(Enumerable.Range(0,15).Select(_ => worker.Act("start")));
    Assert((await second.Act("startup")).State == "outside", "second Station excluded");
    await second.Act("stop");
    Assert(!Directory.EnumerateFiles(root,"station-*.stop*").Any(), "second Station cannot signal");
    Assert(worker.Status().Name == "Home Kontakt" && Count()==2, "one lease");
    Assert(!JsonSerializer.Serialize(worker.Status()).Contains("fake-secret"), "redacted");
    await Emit("waiting_for_server","waiting");
    await Emit("connected","connected");
    await Emit("rendering","rendering");
    await Emit("render_stopped","connected");
    Assert(Count()==2,"no network relaunch");
    await Emit("rendering","rendering");
    await Task.WhenAll(Enumerable.Range(0,8).Select(_ => worker.Act("restart")));
    await Task.Delay(200);
    Assert(Count()==2 && worker.Status().State=="restarting", "defer restart");
    File.WriteAllText(At("input"),"completed");
    await Until(() => Count()==3 && worker.Status().State=="connected","one graceful restart");
    await worker.Act("disable");
    await Emit("rendering","rendering");
    var close = worker.CloseAsync();
    await Task.Delay(150);
    Assert(!close.IsCompleted,"closing waits for render");
    File.WriteAllText(At("input"),"completed");
    await close.WaitAsync(TimeSpan.FromSeconds(10));
    Assert(worker.Status().State == "stopped" && File.ReadAllText(At("stop.request"))=="external","private stop");
    worker = New();
    Assert((await worker.Act("startup")).State=="stopped" && Count()==3,"disabled on restart");
    File.WriteAllText(At("offline"),"");
    await worker.Act("start");
    await Until(() => worker.Status().State=="waiting","delayed first lease", 16);
    await Emit("connected","connected");
    await Emit("authorization","authorization");
    Assert(!worker.Status().Owned && worker.Status().Name==null,"exit resets connection");
    await Task.Delay(300);
    Assert(worker.Status().State=="authorization" && Count()==4,"persistent error, no relaunch");
    await worker.Act("start");
    await Emit("journal","journal");
    Assert(Count()==5 && !File.Exists(At("overlap")), "exclusive leases");
    File.Delete(At("offline"));
    await worker.Act("start");
    await Until(() => worker.Status().State=="connected","start after review");
    await Emit("rendering","rendering");
    await worker.Act("interrupt");
    await Until(() => worker.Status().State=="stopped","confirmed interruption");
    Assert(Count()==6 && !Directory.EnumerateFiles(root,"station-*.stop*").Any(),"stop signal cleanup");
    File.WriteAllText(Path.Combine(settings,"kontakt.json"),"{}");
    Assert((await worker.Act("startup")).State=="uncertain","malformed settings fail closed");
    Console.WriteLine("PASS discovery, settings, external ownership, contention, redaction, network, render, restart, close, authorization and journal");
}
finally
{
    await worker.CloseAsync(true).WaitAsync(TimeSpan.FromSeconds(15));
    await second.CloseAsync(true).WaitAsync(TimeSpan.FromSeconds(15));
    temp.Delete(true);
}
return 0;

int Count() => File.ReadAllLines(At("leases")).Length;
async Task Emit(string input, string expected)
{
    File.WriteAllText(At("new"),input);
    File.Move(At("new"), At("input"));
    await Until(() => worker.Status().State == expected,expected);
}
static async Task Until(Func<bool> condition, string title, int seconds=8)
{
    var timer = Stopwatch.StartNew();
    while (!condition())
    {
        Assert(timer.Elapsed.TotalSeconds < seconds,title);
        await Task.Delay(25);
    }
}
static void Assert(bool ok, string title)
{
    if (!ok) throw new Exception("Failed: " + title);
}
static void Fixture(string root)
{
    string scripts = Directory.CreateDirectory(Path.Combine(root,"venv","Scripts")).FullName;
    foreach (string path in Directory.GetFiles(AppContext.BaseDirectory,"Kontakt.*"))
        File.Copy(path, Path.Combine(scripts, path.EndsWith(".exe") ? "python.exe" : Path.GetFileName(path)));
    string code = Directory.CreateDirectory(Path.Combine(root,"unravel_worker")).FullName;
    File.WriteAllText(Path.Combine(code, "remote_instrument.py"),"fixture");
    File.WriteAllText(Path.Combine(code, "__init__.py"),"");
    File.WriteAllText(Path.Combine(root,"venv","pyvenv.cfg"),"");
    File.WriteAllText(Path.Combine(root,"host.json"),"fixture");
}
static async Task<int> Fake(string[] args)
{
    if (args is ["-I","-B",var script] && Path.GetFileName(script)=="fetch.py")
    {
        if (!File.Exists(script)) return 2;
        File.WriteAllText(Path.Combine(Path.GetDirectoryName(script)!,"package.json"),
            """{"remote_instrument.py":"fake-secret","update_private_host.py":"invalid"}""");
        return 0;
    }
    if (args is not ["-u","-m","unravel_worker.remote_instrument","--host","host.json","--connection","connection.json","--stop-file",var stop]
        || !File.Exists("host.json")) return 2;
    FileStream handle;
    try { handle=File.Open("test.lock",FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None); }
    catch (IOException) { File.WriteAllText("overlap",""); return 2; }
    using var lease = handle;
    File.AppendAllText("leases","lease\n");
    if (stop != "manual.stop")
    {
        Console.Error.WriteLine(new string('x',100000) + "fake-secret");
        Console.WriteLine("not json fake-secret");
        Console.WriteLine("{\"state\":\"connected\",\"token\":\"fake-secret\"}");
        Console.WriteLine("{\"state\":true}");
    }
    if (!File.Exists("offline")) Console.WriteLine("{\"state\":\"connected\",\"name\":\"Home Kontakt\"}");
    bool busy = false;
    var timer = Stopwatch.StartNew();
    while (!File.Exists(stop) && (busy || !File.Exists(stop+".drain")))
    {
        if (timer.Elapsed.TotalSeconds > 60) return 2;
        await Task.Delay(20);
        if (!File.Exists("input")) continue;
        var next=File.ReadAllText("input");
        File.Delete("input");
        if (next is "authorization" or "journal")
        {
            Console.Error.WriteLine(next=="authorization" ? "Worker authentication or endpoint is unavailable." :
                "Worker replay journal is invalid; execution is disabled.");
            return 2;
        }
        busy=next=="rendering";
        Console.WriteLine(JsonSerializer.Serialize(new {state=next}));
    }
    return 0;
}
