const assert = require('node:assert/strict')
const { test, after } = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const root = path.resolve(__dirname,'..')
const cache = new Map()
const stubs = { 'expo-crypto': {}, 'lucide-react-native': new Proxy({}, {get:()=>()=>null}) }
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
