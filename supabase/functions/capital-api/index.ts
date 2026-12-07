import { capitalApi } from '../_shared/generated/cloud/api.js';
import { botAutomation } from '../_shared/generated/cloud/bot.js';

const origin = Deno.env.get('CAPITAL_ORIGIN') ?? 'https://danieliskrin30-lang.github.io';
const appUrl = Deno.env.get('CAPITAL_APP_URL') ?? 'https://danieliskrin30-lang.github.io/capital-os/';
const botToken = Deno.env.get('CAPITAL_TELEGRAM_BOT_TOKEN');
const ownerIds = new Set((Deno.env.get('CAPITAL_TELEGRAM_ALLOWED_IDS') ?? '').split(',').map(id => id.trim()).filter(Boolean));
const apiRoot = Deno.env.get('SUPABASE_URL')!;
const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
const secretKey = keys.default;

async function rpc(name:string,data:Record<string,unknown>) {
  if(typeof secretKey!=='string'||!secretKey.startsWith('sb_secret_'))throw new Error('Server key unavailable');
  const response=await fetch(apiRoot+'/rest/v1/rpc/'+name,{
    method:'POST',headers:{apikey:secretKey,'Content-Type':'application/json'},body:JSON.stringify(data),
  });
  if(!response.ok)throw new Error('Database request failed');
  return response.json();
}
const automation=botAutomation(rpc,async (method,body)=>{
  if(!botToken)return 'failed';
  try{
    const response=await fetch('https://api.telegram.org/bot'+botToken+'/'+method,{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(6000),
    });
    if(response.status===429)return 'retry';
    if(response.status>=500)return 'unknown';
    return response.ok&&(await response.json()).ok?'sent':'failed';
  }catch{return 'unknown';}
},ownerIds,appUrl);
Deno.serve(capitalApi({
  origin,botToken,ownerIds,rpc,
  webhookSecret:Deno.env.get('CAPITAL_TELEGRAM_WEBHOOK_SECRET'),
  botUpdate:automation.update,
  async notificationTick(secret){
    if(!/^[0-9a-f]{64}$/u.test(secret))return;
    if(!(await rpc('capital_cron_guard',{provided:secret})).allow)return;
    return automation.tick();
  },
}));
