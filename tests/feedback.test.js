import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {makeFeedback, readFeedback, saveFeedback} from '../js/feedback-data.js';
import {createFeedbackServer} from '../feedback/server.mjs';

test('drafts survive reopening and do not include trip fields', () => {
  const store = new Map();
  const storage = {getItem: key => store.get(key), setItem: (k,v) => store.set(k,v)};
  const n = makeFeedback('  Wrong turn  ', 'build', 'demo');
  saveFeedback(storage,n);
  saveFeedback(storage,{...n,text:'Wrong first turn'});
  assert.deepEqual(readFeedback(storage),[{...n,text:'Wrong first turn'}]);
  assert.deepEqual(Object.keys(n).sort(),['build','id','mode','text']);
});

test('private queue separates permissions, de-duplicates retries and sorts triaged notes', async () => {
  const intake = 'a'.repeat(36), review = 'b'.repeat(36), origin = 'https://example.org';
  const server = createFeedbackServer({dbPath:':memory:',origin,intakeToken:intake,reviewToken:review}).listen(0,'127.0.0.1');
  await once(server,'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/feedback';
  const request = (path, method, token, data, from) => fetch(base+path,{method,headers:{
    ...(token ? {Authorization:'Bearer '+token} : {}), ...(from ? {Origin:from} : {}),
    ...(data ? {'Content-Type':'application/json'} : {})
  },body:data ? JSON.stringify(data) : undefined});
  try {
    const n = makeFeedback('Lost GPS','build','demo'), p=makeFeedback('Font','build','demo');
    assert.equal((await request('','GET')).status,401);
    assert.equal((await request('','GET',intake)).status,401);
    assert.equal((await request('','POST',review,n,origin)).status,401);
    assert.equal((await request('','POST',intake,n,'https://wrong.example')).status,403);
    assert.equal((await request('','POST',intake,n,origin)).status,201);
    assert.equal((await request('','POST',intake,n,origin)).status,201);
    assert.equal((await request('','POST',intake,{...n,text:'conflict'},origin)).status,409);
    assert.equal((await request('','POST',intake,p,origin)).status,201);
    const triage={priority:0, reason:'Blocks the demo',owner:'Claude',status:'Open'};
    assert.equal((await request('/'+n.id,'PATCH',intake,triage)).status,401);
    assert.equal((await request('/'+n.id,'PATCH',review,triage)).status,200);
    const rows=await (await request('','GET',review)).json();
    assert.equal(rows.length,2); assert.equal(rows[0].id,n.id); assert.equal(rows[0].priority,0);
  } finally { server.close(); await once(server,'close'); }
});
