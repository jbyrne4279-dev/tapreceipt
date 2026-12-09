import 'dotenv/config';
import { createApp } from './app.js';
import { usingSupabase } from './db.js';

const port = Number(process.env.PORT ?? 3000);
createApp().listen(port, () => {
  console.log(`TapReceipt listening on :${port} (${usingSupabase ? 'Supabase' : 'in-memory'} storage)`);
});
