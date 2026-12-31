// The registry writer serializes changes. Neither file is part of a SQLite
// snapshot. A torn pair requires independent review, never automatic repair.
import {createHash,randomBytes} from 'node:crypto';
import {appendFileSync,closeSync,fsyncSync,mkdirSync,openSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pendingUpdate} from './hot-update.mjs';
import {exists,privateDir,privateFile} from './town-maintenance.mjs';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const hex=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const check=ok=>{if (!ok) throw Error('INVALID_MEMORY_PROTECTION');};
const line=row=>JSON.stringify(row)+'\n';
function syncDir(path) {
  const fd=openSync(path,'r');
  try {fsyncSync(fd);} finally {closeSync(fd);}
}
export function hasProtection(folder) {
  return exists(join(folder,'memory-protection')) || exists(join(folder,'memory-witness'));
}
// Only a durable, unstarted cut can account for a genesis without its SQL
// row. Bind the nonce before either file is written, not on a later retry.
export function migrationGenesis(folder,databaseId,watermark) {
  const hold=pendingUpdate(folder);
  if (!hold) return;
  const online=hold.onlineMemory,input=online?online.input:hold.input;
  const stopped=online?online.stopped:hold.first;
  check(hold.phase==='hold' && hold.from==='0.6.13' && ['0.6.14','0.6.15','0.6.16','0.6.17','0.6.18','0.6.19','0.6.20','0.6.21'].includes(hold.to) && hex(input) &&
    (watermark===undefined || input===watermark) && (online?hex(online.approval) && !hold.memoryVersion:hold.memoryVersion===2) &&
    stopped?.status==='verified' && hex(stopped.sha256) && stopped.worlds===hold.first.worlds &&
    typeof stopped.name==='string' && stopped.name.endsWith('.universe.ema'));
  return hash(['ema-genesis-v2',databaseId,hold.id,hold.sha256,online?.approval??null,input,stopped.name,stopped.sha256]);
}
export function openProtection({folder,databaseId,create=false,genesisNonce}) {
  privateDir(folder);
  check(typeof databaseId==='string' && databaseId.length>0 && typeof create==='boolean' &&
    (genesisNonce===undefined || hex(genesisNonce)));
  const dir=join(folder,'memory-protection'),log=join(dir,'events'),witness=join(folder,'memory-witness');
  const identity=hash(['ema-memory-v2',databaseId]);
  if (create) {
    check(!hasProtection(folder));
    mkdirSync(dir,{mode:0o700});
    const genesis={identity,nonce:genesisNonce??randomBytes(32).toString('hex')};
    const options={flag:'wx',mode:0o600,flush:true};
    writeFileSync(log,line(genesis),options);
    writeFileSync(witness,line({seq:0,digest:hash(genesis)}),options);
    syncDir(dir);syncDir(folder);
  }
  let stamp,head,events,changes,origin;
  function fingerprint() {
    check(exists(dir) && exists(witness));privateDir(dir);check(exists(log));
    return [log,witness].map(path=>{
      const {dev,ino,size,ctimeMs}=privateFile(path);
      return [dev,ino,size,ctimeMs].join('/');
    }).join(':');
  }
  function next({key,kind,status,changeId}) {
    check(hex(key) && hex(changeId) && ['revoke','forget','delete','replace'].includes(kind));
    check(status==='INTENT' || status==='DONE');
    const prior=changes.get(changeId);
    check(!prior || (prior.kind===kind && prior.key===key));
    if (prior?.[status]) return prior[status];
    check(status==='INTENT' || prior?.INTENT);
    const seq=head.seq+1,digest=hash([identity,head.digest,seq,key,kind,status,changeId]);
    return Object.freeze({seq,digest,key,kind,status,changeId});
  }
  function accept(row) {
    const {seq,digest,changeId,key,kind,status}=row;
    head=Object.freeze({seq,digest});events.push(row);
    changes.set(changeId,{...changes.get(changeId),key,kind,[status]:row});
  }
  function refresh() {
    const before=fingerprint();
    if (stamp===before) return;
    const previous=head;
    try {
      const lines=readFileSync(log,'utf8').split('\n');
      check(lines.pop()==='');
      const first=lines.shift(),{nonce}=JSON.parse(first),genesis={identity,nonce};
      check(hex(nonce) && JSON.stringify(genesis)===first && (genesisNonce===undefined || nonce===genesisNonce));
      origin=head=Object.freeze({seq:0,digest:hash(genesis)});events=[];changes=new Map();
      let anchors=line(head);
      for (const raw of lines) {
        const row=next(JSON.parse(raw));
        check(row.seq===head.seq+1 && JSON.stringify(row)===raw);
        accept(row);anchors+=line(head);
      }
      check(!previous || (previous.seq<=head.seq && anchors.includes(line(previous))));
      check(readFileSync(witness,'utf8')===anchors && fingerprint()===before);
      stamp=before;
    } catch {stamp=undefined;head=previous;throw Error('INVALID_MEMORY_PROTECTION');}
  }
  refresh();
  return Object.freeze({
    head(){refresh();return head;},
    matches(seq,digest){refresh();return (seq===0?origin:events[seq-1])?.digest===digest;},
    records(){refresh();return events.slice();},
    append(input){
      refresh();const row=next(input);
      if (row.seq<=head.seq) return row;
      const options={flush:true,flag:'a'};
      appendFileSync(log,line(row),options);
      appendFileSync(witness,line({seq:row.seq,digest:row.digest}),options);
      refresh();check(head.digest===row.digest);
      return row;
    },
  });
}
