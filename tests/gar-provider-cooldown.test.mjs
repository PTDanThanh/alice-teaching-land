import test from 'node:test';
import assert from 'node:assert/strict';
import {createProviderCooldown} from '../lib/writing/pipeline/provider-cooldown.ts';
test('429 cooldown isolates providers and expires',async()=>{let now=0;const run=createProviderCooldown(()=>now);let calls=0;await assert.rejects(run('groq',async()=>{throw Object.assign(new Error('AI_RATE_LIMITED'),{retryAfterMs:2000})}));await assert.rejects(run('groq',async()=>++calls),/AI_RATE_LIMITED/);assert.equal(calls,0);assert.equal(await run('gemini',async()=>42),42);now=2000;assert.equal(await run('groq',async()=>++calls),1);});
test('schema error does not open cooldown',async()=>{const run=createProviderCooldown();await assert.rejects(run('groq',async()=>{throw Error('AI_SCHEMA_INVALID')}));assert.equal(await run('groq',async()=>1),1);});
test('GAR08E local block reports remaining time without network call',async()=>{const run=createProviderCooldown(()=>0);await assert.rejects(run('groq',async()=>{throw Object.assign(new Error('AI_RATE_LIMITED'),{retryAfterMs:3000})}));let remaining=0;await assert.rejects(run('groq',async()=>assert.fail('network called'),ms=>{remaining=ms;}));assert.equal(remaining,3000);});
