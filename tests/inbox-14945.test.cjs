const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
function fixture() {
  const constructors = {};
  const ctx = vm.createContext({
    console: {log(){}}, GWF_USER: {id:()=>1}, t:k=>k, GWFPagination:class{},
    angular:{module:()=>({service:(k,f)=>{constructors[k]=f;}})},
    GWS_Message:class{cmd(){return this;} sync(){return this;} write32(){return this;}}
  });
  for (const f of ['model/lup-query-message','model/lup-query-thread','service/lup-chat-service','service/lup-notification-service']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',f+'.js'),'utf8'),ctx);
  }
  ctx.LUP_QueryMessage.UserSrvc={getOrCreate:id=>({isSelf:()=>id===1})};
  const frame=(...words)=>({read32:()=>words.shift(),read8:()=>words.shift(),hasMore:()=>words.length>0});
  const sent=[], counts=[];
  const root={$on(){},updateNotificationCount(){counts.push(chat.unreadMessages());}};
  const sock={sendBinary:()=>new Promise((resolve,reject)=>sent.push({resolve,reject}))};
  const chat=new constructors.ChatSrvc(root,Promise,{},sock,{},{},{showMessage(){}});
  const notices=new constructors.NotificationSrvc(root,Promise,sock,{},{},chat);
  const message=(id,from=2)=>{
    const m=chat.getMessage(id);
    Object.assign(m.JSON,{lupqm_from:from,lupqm_to:from===2?1:2,lupqm_thread:32,lupqm_created:10,lupqm_read:0});
    return m;
  };
  return {chat,message,sent,counts,frame,total:n=>notices.gotUnreadCount(frame(7,n))};
}
test('Inbox retains server total for unopened conversations and counts a new incoming PM once',()=>{
  const {chat,message,total}=fixture();
  total(3);assert.equal(chat.unreadMessages(),3);
  chat.receiveQuery(message(4,1));assert.equal(chat.unreadMessages(),3);
  const m=message(7);chat.receiveQuery(m);chat.receiveQuery(m);
  assert.equal(chat.unreadMessages(),4);
  assert.equal(chat.QUERIES[0].unreadCount(),1);
  chat.reset();assert.equal(chat.unreadMessages(),0);
});
test('A failed or unfinished receipt keeps the badge, retry clears it exactly once',async()=>{
  const {chat,message,sent,counts,frame,total}=fixture();
  const m=message(7);chat.receiveQuery(m);total(1);
  const read=chat.updateReadState(m);await chat.updateReadState(m);
  assert.equal(sent.length,1);assert.equal(chat.unreadMessages(),1);
  sent[0].reject(new Error('offline'));await assert.rejects(read,/offline/);
  assert.equal(m.pending,false);assert.equal(chat.unreadMessages(),1);
  const retry=chat.updateReadState(m);
  sent[1].resolve(frame(7,50,51,0));await retry;
  assert.equal(m.isRead(),true);assert.equal(chat.QUERIES[0].unreadCount(),0);
  assert.deepEqual(counts,[0]);
  total(2);chat.parseQueryMessageRead(frame(7,50,51,1));
  assert.equal(chat.unreadMessages(),2);
});
test('Local count before initial sync excludes outgoing PMs, preserves totals on loading history and re-counts after deletion',async()=>{
  const {chat,message,counts,frame,total,sent}=fixture();
  chat.receiveQuery(message(7));chat.receiveQuery(message(8,1));
  assert.equal(chat.unreadMessages(),1);
  const thread=chat.QUERIES[0];total(4);
  const load=chat.loadThreadMessages(thread);sent[0].resolve(frame());await load;
  assert.deepEqual(counts,[4]);
  const del=chat.deleteQuery(thread);assert.equal(chat.unreadMessages(),4);
  sent[1].resolve(frame(2));await del;
  assert.deepEqual(counts,[4,3]);assert.equal(chat.QUERIES.length,0);
});
test('A repeated server snapshot at reconnect and the first opening of an unread conversation count it once',async()=>{
  const {chat,message,sent,frame,total,counts}=fixture();
  total(1);total(1);
  assert.equal(chat.unreadMessages(),1);
  const m=message(7),thread=chat.forMessage(m);
  assert.equal(thread.unreadCount(),0);
  chat.loadMessage=response=>chat.MESSAGES[response.read32()];
  const load=chat.loadThreadMessages(thread);sent[0].resolve(frame(7));await load;
  assert.equal(thread.unreadCount(),1);
  chat.receiveQuery(m);
  assert.equal(chat.unreadMessages(),1);
  const read=chat.updateReadState(m);sent[1].resolve(frame(7,50,51,0));await read;
  assert.deepEqual(counts,[1,0]);
});
