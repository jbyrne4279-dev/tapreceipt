#!/usr/bin/env node
/**
 * Deletes receipts past their expiry. Run on a schedule — a daily cron on
 * Railway, or any scheduler that can invoke a command.
 *
 * Expiry only hid receipts before; this is what makes the 30-day promise in the
 * privacy notice true.
 */
import 'dotenv/config';
import { purgeExpiredReceipts } from '../src/db.js';

const removed = await purgeExpiredReceipts();
console.log(`Purged ${removed} expired receipt${removed === 1 ? '' : 's'}.`);
