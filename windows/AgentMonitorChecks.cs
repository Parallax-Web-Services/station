using System.IO;
using System.IO.Compression;
using System.Text.Json;

namespace Parallax.Station;

internal static class AgentMonitorChecks
{
    internal static async Task Run()
    {
        if (new AgentPreferences() is not { History:false, Presence:false })
            throw new InvalidOperationException("Activity and history must be opt-in.");
        var local = AgentMonitor.Combine(["cursor","antigravity"],JsonSerializer.SerializeToElement(new {
            agents = new[] { new { provider = "codex",count=2 } },
            sessions = new[] {
                new { provider="codex", id=new string('d',64), title="Build" },
                new { provider="codex", id="private-session-id", title="Not a safe public id" }
            }
        }));
        if (local.GetProperty("agents").EnumerateArray().Count(x=>x.GetProperty("active").GetBoolean()) != 3 ||
            local.GetProperty("sessions").GetArrayLength()!=1) throw new InvalidOperationException("Invalid live agent snapshot.");

        var recent=AgentMonitor.Combine([],JsonSerializer.SerializeToElement(new {
            agents=Array.Empty<object>(), sessions=new[]{new {provider="claude",id=new string('e',64),
                active=false, title="Desktop fixture", source="windows", updatedAt="2027-01-02T15:23:20.000Z"}}
        }));
        var archived=AgentMonitor.SharedSessions(recent,true).Single();
        if (AgentMonitor.SharedSessions(recent,false).Length!=0 || archived.GetProperty("active").GetBoolean() ||
            archived.GetProperty("source").GetString()!="windows" ||
            recent.GetProperty("agents").EnumerateArray().Any(a=>a.GetProperty("active").GetBoolean()))
            throw new InvalidOperationException("Recent sessions must stay distinct from live jobs.");

        var key=new string('b',64);
        string chunk=JsonSerializer.Serialize(new {provider="claude",id=key,title="Fixture",offset=0,nextOffset=70,
            messages=new[] {new {role="user",text="Private message fixture"}}});
        var receipt=new StringWriter();
        var result=await AgentMonitor.Transfer(new StringReader(chunk+"\n{\"done\":true,\"more\":false,\"skippedLargeRecords\":1}\n"),
            receipt,key,value=>Task.FromResult(JsonSerializer.SerializeToElement(new {nextOffset=70})),CancellationToken.None);
        if (result.more || result.skipped != 1 || !receipt.ToString().Contains("\"nextOffset\":70") ||
            receipt.ToString().Contains("Private message fixture")) throw new InvalidOperationException("Invalid sync receipt.");
        foreach (string invalid in new[]{chunk,chunk.Replace("\"role\":\"user\"","\"role\":\"tool\"")})
        {
            receipt=new StringWriter();
            bool called=false;
            try
            {
                await AgentMonitor.Transfer(new StringReader(invalid+"\n"),receipt,key,value=>{
                    called=true;
                    return Task.FromResult(JsonSerializer.SerializeToElement(new {nextOffset=71}));
                },CancellationToken.None);
                throw new InvalidOperationException("Sync accepted a mismatched receipt.");
            }
            catch (InvalidDataException) {}
            if (called!=(invalid==chunk) || receipt.ToString().Contains("nextOffset"))
                throw new InvalidOperationException("An unacknowledged message advanced the local cursor.");
        }
        using var bytes=new MemoryStream();
        await AgentMonitor.WriteKits(bytes,offset=>Task.FromResult(JsonSerializer.SerializeToElement(
            new {kit=new {version="parachute.context-kit/v1",offset},nextOffset=offset==0?(int?)2:null})));
        bytes.Position=0;
        using var zip=new ZipArchive(bytes,ZipArchiveMode.Read);
        if (zip.Entries.Count!=2) throw new InvalidOperationException("Parachute export lost a page.");
    }
}
