import {createHmac,randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';

const derive=promisify(scrypt);
// Penguin workbench members share one owner. This extra check concerns only
// external-account administration, never ordinary entry or chat. The first
// successful administrative write enrolls the verifier in the same transaction.
export function channelAdmin(db,requireThat) {
  db.exec(`CREATE TABLE IF NOT EXISTS town_channel_admin(singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    salt BLOB NOT NULL, verifier BLOB NOT NULL) STRICT`);
  const get=()=>db.prepare('SELECT salt,verifier FROM town_channel_admin').get();
  const status=()=>get()?'required':'setup';
  let pending=false,failures=0,retryAt=0;
  async function authenticate(code,setup) {
    requireThat(typeof code==='string' && code.trim().length>=8 && code.length<=128 && code.isWellFormed(),'CHANNEL_PASSWORD');
    requireThat(!pending && Date.now()>=retryAt,'LIMIT');
    const existing=get();
    requireThat(existing || setup,'CHANNEL_PASSWORD');
    const salt=existing?.salt??randomBytes(16);
    pending=true;
    try {
      const key=await derive(code,salt,64);
      const verifier=key.subarray(0,32);
      if (existing && !timingSafeEqual(verifier,existing.verifier)) {
        if (++failures>=4) retryAt=Date.now()+Math.min(60000,1000*2**(failures-4));
        key.fill(0);requireThat(false,'CHANNEL_PASSWORD');
      }
      failures=retryAt=0;
      return {
        verify() {
          if (!existing) db.prepare('INSERT INTO town_channel_admin VALUES(1,?,?)').run(salt,verifier);
          else requireThat(timingSafeEqual(get().verifier,verifier),'CHANNEL_PASSWORD');
        },
        // Bind idempotency to the full command without storing a plaintext
        // secret or a dictionary-testable unsalted digest of the application key.
        fingerprint:payload=>createHmac('sha256',key.subarray(32)).update(JSON.stringify(payload)).digest('hex'),
        dispose:()=>key.fill(0),
      };
    } finally {pending=false;}
  }
  return {status,authenticate};
}
