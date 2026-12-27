const assert = require('node:assert/strict')
const { test, after } = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const root = path.resolve(__dirname,'..')
const cache = new Map()
const stubs = {
  'expo-crypto': {},
  'expo-secure-store': {},
  'expo/fetch': { fetch: (...args) => global.fetch(...args) },
  'lucide-react-native': new Proxy({}, {get:()=>()=>null}),
}
let response
const originalFetch = global.fetch
global.fetch = async (url, init) => {
  // Every request is mocked, including SMS and payment-related functions.
  assert.equal(typeof response, 'function', 'No network access allowed in this test')
  return new Response(JSON.stringify(response(url,init)),{status:200,headers:{'content-type':'application/json'}})
}
after(()=>{global.fetch = originalFetch})
function load(p) {
  p=path.resolve(root,p)
  if(!p.endsWith('.ts'))p+='.ts'
  if(cache.has(p))return cache.get(p).exports
  const mod={exports:{}};cache.set(p,mod)
  const code=ts.transpileModule(fs.readFileSync(p,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText
  new Function('require','module','exports',code)((id)=>id.startsWith('.')?load(path.resolve(path.dirname(p),id)):Object.hasOwn(stubs,id)?stubs[id]:require(id),mod,mod.exports)
  return mod.exports
}
const H=load('src/services/hbeu')
const W=load('src/services/washpayer')
const Q=load('src/services/qzhq')
const A=load('src/services/apps')
const T=load('src/utils/checkoutTicket')
const U=load('src/services/ujing')

test('Ujing status refresh does not depend on the program endpoint', async () => {
  const calls = []
  response = url => {
    calls.push(url)
    return {code:'0',data:{result:{deviceId:'washer',createOrderEnabled:'1',deviceNo:3}}}
  }
  const device = await U.scanUjingDevice({token:'mock'}, 'code')
  assert.equal(device.deviceNo, '3')
  assert.equal(device.createOrderEnabled, true)
  assert.deepEqual(calls, [U.UJING_BASE + 'devices/scanWasherCode'])
  await assert.rejects(U.scanUjingWasher({token:'mock'}, 'code', 'other'), /不匹配/)
  response = () => ({code:500})
  assert.equal(await U.describeUjingDevice({token:'mock'}, device), device)
  response = () => ({code:401})
  await assert.rejects(U.describeUjingDevice({token:'mock'}, device), e => e.authInvalid)
})
test('Ujing retains busy washer metadata and never offers a program for it', async () => {
  response = () => ({code:0,data:{result:{
    deviceId:'washer',createOrderEnabled:false,storeName:'A',deviceNo:'2',reason:'busy',
  }}})
  const program = await U.scanUjingWasher({token:'mock'}, 'code')
  assert.equal(program.storeName,'A')
  assert.equal(program.deviceNo,'2')
  assert.equal(program.createOrderEnabled,false)
  assert.deepEqual(program.models,[])
  await assert.rejects(U.createUjingWasherOrder({token:'mock'},program,1), /有效档位/)
})
test('Ujing rejects missing or malformed acceptance codes and mismatched devices', async () => {
  for (const errorCode of [undefined, null, false, '', '0oops', 0.1, 1]) {
    response = url => url.includes('/control/start')
      ? {code:1703,data:{errorCode}} : {code:0,data:{status:21}}
    await assert.rejects(U.startUjingWasherOrder({token:'mock'},'order'), /受理/)
  }
  response = url => url.includes('/control/start')
    ? {code:'1703',data:{errorCode:'0'}} : {code:0,data:{status:21}}
  assert.equal((await U.startUjingWasherOrder({token:'mock'},'order')).status,'21')
  response = url => url.includes('/scanWasherCode')
    ? {code:0,data:{result:{deviceId:'first',createOrderEnabled:true}}}
    : {code:0,data:{deviceId:'other',storeId:'store'}}
  await assert.rejects(U.scanUjingWasher({token:'mock'}, 'code'), /不匹配/)
})
test('HBEU rejects empty user when card query fails',async()=>{
  response=url=>url.includes('/berserker-base/user')?{code:200,data:{}}:{code:500,msg:'mock failure'}
  await assert.rejects(H.sessionFromAccessToken('mock-token'),/无法验证/)
})
test('HBEU valid user accepts login when cards unavailable',async()=>{
  response=url=>url.includes('/berserker-base/user')?{code:'200',data:{sno:'mock-student',name:'test'}}:{code:500}
  const session=await H.sessionFromAccessToken('mock-token')
  assert.equal(session.sno,'mock-student')
})
test('HBEU valid card may confirm login if user endpoint fails',async()=>{
  response=url=>url.includes('/berserker-base/user')?{code:500}:{code:200,data:{card:[null,{account:'mock-card',sno:'mock-student'}]}}
  const session=await H.sessionFromAccessToken('mock-token')
  assert.equal(session.sno,'mock-student')
})
test('HBEU null response is typed service error, not TypeError',async()=>{
  response=()=>null
  await assert.rejects(H.fetchHbeuUser({access_token:'mock'}),H.HbeuError)
})
test('malformed directory entries do not suppress valid service',async()=>{
  response=()=>({code:200,data:[null,{appCode:123,appName:'fallback name',website:'/item',appDesc:42},{appCode:'good',appName:'good',webAppWebsite:'/service'},{appCode:'hidden',appName:'hidden',website:'/hide',flagIsShow:false}]})
  const services=A.toHbeuServiceApps(await H.fetchHbeuApps())
  assert.equal(services.length,2)
  assert.ok(services.some(item=>item.id==='hbeu:good'))
})
test('Washpayer rejects unknown nonzero result',async()=>{
  response=()=>({result:500,description:'mock invalid'})
  await assert.rejects(W.wpUserInfo('mock'),W.WashpayerError)
})
test('Washpayer result success without identity is rejected',async()=>{
  response=()=>({result:1,payload:{}})
  await assert.rejects(W.wpUserInfo('mock'),/缺少账号标识/)
})
test('Washpayer accepts well-formed account and numeric string result',async()=>{
  response=()=>({result:'1',payload:{userId:'mock-id',balance:'0.00'}})
  assert.equal((await W.wpUserInfo('mock')).userId,'mock-id')
})
test('QZHQ refuses missing loginCode even when errorCode is zero',async()=>{
  response=()=>({errorCode:0,data:{}})
  await assert.rejects(Q.smsLoginQzhq('00000000000','000000'),Q.QzhqError)
})
test('QZHQ accepts valid mock login with numeric string result',async()=>{
  response=()=>({errorCode:'0',data:{loginCode:'mock-code',projectId:47}})
  assert.equal((await Q.smsLoginQzhq('00000000000','000000')).loginCode,'mock-code')
})
test('checkout ticket is single-use, owner-bound and expires',()=>{
  let id=0,now=0
  const tickets=T.createCheckoutStore(()=>String(++id),()=>now)
  const ticket=tickets.issue({html:'<form></form>',baseUrl:'https://www.washpayer.com'},'mock-owner','payment',false)
  assert.equal(tickets.consume(ticket,'other-account'),null)
  assert.equal(tickets.consume(ticket,'mock-owner').title,'payment')
  assert.equal(tickets.consume(ticket,'mock-owner'),null)
  const next=tickets.issue({url:'https://example.invalid/checkout'},'mock-owner','payment',false)
  now=120001
  assert.equal(tickets.consume(next,'mock-owner'),null)
})
test('checkout rejects unsafe base origin and non-HTTPS URL',()=>{
  const tickets=T.createCheckoutStore(()=> 'id')
  assert.throws(()=>tickets.issue({html:'<form></form>',baseUrl:'https://washpayer.com.example.invalid'},'owner','payment',true))
  assert.throws(()=>tickets.issue({url:'http://example.invalid'},'owner','payment',true))
  assert.equal(tickets.consume('arbitrary-deep-link','owner'),null)
})
test('timetable sync reads official session without storing or forwarding passwords',()=>{
  const scripts=load('src/services/jwxtScripts')
  const script=scripts.buildTimetableScript('http://219.138.200.19/jwglxt/home',{xnm:'2026',xqm:'3'})
  assert.doesNotThrow(()=>new Function(script))
  assert.match(script,/location\.origin !== "http:\/\/219\.138\.200\.19"/)
  assert.match(script,/localStorage\.removeItem\('__zk_login'\)/)
  assert.doesNotMatch(script,/localStorage\.setItem|captured\.p|password:/)
  assert.equal(scripts.buildCaptureScript,undefined)
  assert.equal(scripts.buildAutoLoginScript,undefined)
})
