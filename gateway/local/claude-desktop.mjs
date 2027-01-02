import { closeSync, fstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { directory, fdPath, readFlags, sensitive } from './observation.mjs';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const maxBytes = 512 * 1024;

// Desktop's local_<id> index and the CLI transcript have different IDs.
// Only the CLI UUID and a display label leave this metadata reader.
function labelIndex(env, wanted, now) {
  const labels = new Map();
  const home = env.STATION_WINDOWS_HOME;
  if (!home || !isAbsolute(home) || !wanted.size) return labels;
  let examined = 0;
  const visit = (path,depth) => {
    let dir;
    try {
      dir = directory(path);
      const children = readdirSync(fdPath(dir), {withFileTypes:true});
      for (const child of children) {
        if (depth && child.isDirectory() && uuid.test(child.name)) {
          visit(join(path,child.name),depth-1);
          continue;
        }
        if (depth || !child.isFile() || !/^local_[a-f0-9-]{36}\.json$/i.test(child.name)) continue;
        let file;
        try {
          file = openSync(fdPath(dir)+'/'+child.name,readFlags);
          const stat = fstatSync(file);
          if (!stat.isFile() || stat.uid!==process.getuid() || stat.nlink!==1 ||
              !stat.size || stat.size>maxBytes || stat.mtimeMs<now-86400000 || examined>=40) continue;
          examined++;
          const buffer = Buffer.alloc(stat.size);
          if (readSync(file,buffer,0,buffer.length,0)!==buffer.length) continue;
          const meta = JSON.parse(buffer.toString('utf8'));
          if (typeof meta.cliSessionId!=='string' || !uuid.test(meta.cliSessionId)) continue;
          const key=meta.cliSessionId.toLowerCase();
          if (!wanted.has(key) || labels.get(key)?.modified>=stat.mtimeMs) continue;
          let title='';
          if (typeof meta.title==='string' && !sensitive(meta.title)) {
            title = Array.from(meta.title.toWellFormed().replace(/\p{C}/gu,' ').replace(/\s+/g,' ').trim()).slice(0,100).join('');
          }
          labels.set(key,{title,archived:meta.isArchived===true,modified:stat.mtimeMs});
        } catch { /* Desktop may replace its index while Station is scanning. */ }
        finally { if (file!==undefined) closeSync(file); }
      }
    } catch { /* Desktop metadata is optional. */ }
    finally { if (dir!==undefined) closeSync(dir); }
  };
  for (const root of ['Local/Claude-Data/claude_pzs8sxrjxfjjc', 'Roaming/Claude']) {
    visit(join(home,'AppData',root,'claude-code-sessions'),2);
  }
  return labels;
}

export function claudeRecent(files,env,now,live) {
  // Desktop can mirror the same conversation on both filesystems. Collapse
  // mirrors only for display and keep both original sync receipts intact.
  const grouped=new Map();
  for (const item of files) {
    const stem = item.name.slice(0,-6).toLowerCase();
    const key = uuid.test(stem) ? stem : item.id;
    const prior = grouped.get(key);
    if (!prior || item.modified>prior.modified || item.modified===prior.modified && item.size>prior.size)
      grouped.set(key,item);
  }
  const labels = labelIndex(env,grouped,now);
  const active = new Set(files.filter(row=>live.has(row.id)).map(row=>row.name.slice(0,-6).toLowerCase()));
  const rows=[];
  for (const [key,item] of grouped) {
    const meta = labels.get(key);
    if (live.has(item.id) || active.has(key) || meta?.archived) continue;
    rows.push({...item,title:meta?.title || 'Claude Code · '+item.id.slice(0,8)});
  }
  return rows;
}
