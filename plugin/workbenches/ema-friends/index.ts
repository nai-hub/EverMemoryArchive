import type { WorkbenchPackage, WorkbenchResponse } from '@prismshadow/penguin-server/plugin';

// The lifetime belongs to Penguin's module tree, independent of browser tabs.
const source = new URL(import.meta.url.includes('/.build/') ? '../../' : './',import.meta.url);
export default {
  modules:{
    Workbench:{
      create({use,effect}) {
        const lifetime = new AbortController();
        const app = import(new URL('lib-v0517/service.mjs',source).href)
          .then(module=>module.service(use.host,{signal:lifetime.signal})).catch(()=>null);
        effect(()=>{
          lifetime.abort();
          void app.then(instance=>instance?.close());
        });
        return {api:{main:{async handle(req):Promise<WorkbenchResponse> {
          const instance=await app;
          if (!instance) return {status:503,body:{error:'UNAVAILABLE'}};
          return instance.handle(req);
        }}}};
      }
    }
  }
} satisfies WorkbenchPackage;
