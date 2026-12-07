import { capitalApi } from '../_shared/generated/cloud/api.js';

const origin = Deno.env.get('CAPITAL_ORIGIN') ?? 'https://danieliskrin30-lang.github.io';
const appUrl = Deno.env.get('CAPITAL_APP_URL') ?? 'https://danieliskrin30-lang.github.io/capital-os/';
const botToken = Deno.env.get('CAPITAL_TELEGRAM_BOT_TOKEN');
const ownerIds = new Set((Deno.env.get('CAPITAL_TELEGRAM_ALLOWED_IDS') ?? '').split(',').map(id => id.trim()).filter(Boolean));
const apiRoot = Deno.env.get('SUPABASE_URL')!;
const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
const secretKey = keys.default;
Deno.serve(capitalApi({
  origin, botToken, ownerIds,
  webhookSecret: Deno.env.get('CAPITAL_TELEGRAM_WEBHOOK_SECRET'),
  async rpc(name, data) {
    if (typeof secretKey !== 'string' || !secretKey.startsWith('sb_secret_')) throw new Error('Server key unavailable');
    const response = await fetch(apiRoot + '/rest/v1/rpc/' + name,{
      method:'POST',headers:{ apikey:secretKey,'Content-Type':'application/json' },body:JSON.stringify(data),
    });
    if (!response.ok) throw new Error('Database request failed');
    return response.json();
  },
  async botReply(id) {
    if (!botToken) throw new Error('Bot unavailable');
    const response = await fetch('https://api.telegram.org/bot' + botToken + '/sendMessage',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({chat_id:id,text:'Откройте CAPITAL OS, чтобы проверить остатки и планы.',
        reply_markup:{inline_keyboard:[[{text:'Открыть CAPITAL OS',web_app:{url:appUrl}}]]}}),
    });
    if (!response.ok) throw new Error('Bot reply failed');
  },
}));
