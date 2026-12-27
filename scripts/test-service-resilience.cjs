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
  '@react-native-async-storage/async-storage': {},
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
const S=load('src/services/shehuitong')

test('Shehuitong does not treat string false or zero as permission to operate', async () => {
  const session = {cookies:{}}
  response = () => ({code:'0',data:{Pos:{ID:2,Active:'0'},Active:'false',StartStatus:'0',StopStatus:'false'}})
  assert.equal((await S.scanShehuitongPos(session,'qr')).pos.active,false)
  assert.equal((await S.fetchShehuitongQuote(session,1,2,3)).active,false)
  const line = await S.fetchShehuitongOrderLineStatus(session,'a')
  assert.equal(line.startStatus,false)
  assert.equal(line.stopStatus,false)
  response = () => ({code:0,data:{StartStatus:'1',StopStatus:true}})
  assert.equal((await S.fetchShehuitongOrderLineStatus(session,'a')).startStatus,true)
})
test('Shehuitong rejects stale order data and accepts nested order details', async () => {
  const session = {cookies:{}}
  response = () => ({code:0,data:{Serial:'b',State:2}})
  await assert.rejects(S.fetchShehuitongOrder(session,'a'), /不匹配/)
  await assert.rejects(S.fetchShehuitongOrderLineStatus(session,'a'), /不匹配/)
  response = () => ({code:0,data:{State:{ID:'invalid'}}})
  await assert.rejects(S.fetchShehuitongOrder(session,'a'), /缺少状态/)
  response = () => ({code:0,data:{Order:{Serial:'a',State:'3'}}})
  assert.equal((await S.fetchShehuitongOrder(session,'a')).stateId,3)
  const order = {serial:'a',posId:1}
  assert.throws(() => S.resolveWashPosition(order,{orderSerial:'a',posId:2}), /不匹配/)
  assert.throws(() => S.resolveWashPosition(order,{orderSerial:'b',posId:1}), /不匹配/)
  assert.equal(S.resolveWashPosition(order,null,2),1)
})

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
test('Ujing forwards only an available model for the scanned device', async () => {
  const session = {token:'mock'}
  let sent
  response = (url,init) => {
    if (url.endsWith('/scanWasherCode')) {
      return {code:0,data:{result:{deviceId:'washer',deviceNo:'3',createOrderEnabled:true}}}
    }
    if (url.endsWith('/orders/create')) {
      sent = JSON.parse(init.body)
      return {code:0,data:{orderId:'order'}}
    }
    return {code:0,data:{storeId:'store',deviceWashModel:[
      {workModelId:4,hide:true},{workModelId:7,basePrice:300},
    ]}}
  }
  const program = await U.scanUjingWasher(session,'qr','washer')
  assert.equal(program.deviceNo,'3')
  await assert.rejects(U.createUjingWasherOrder(session,program,4), /有效档位/)
  assert.equal(sent,undefined)
  const order = await U.createUjingWasherOrder(session,program,7)
  assert.equal(order.orderId,'order')
  assert.equal(sent.deviceId,'washer')
  assert.equal(sent.deviceWashModelId,7)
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

// Exercise the provider callbacks without mounting a native view. Each render reuses
// the same state and refs. Initialization, persistence effects and timers stay off.
function laundryHarness(ujing, shehuitong, delay = resolve => resolve()) {
  const slots = []
  let index
  const hooks = {
    createContext: () => ({}),
    useCallback: fn => fn,
    useMemo: fn => fn(),
    useEffect: () => {},
    useRef(initial) {
      const i = index++
      return slots[i] ??= {current:initial}
    },
    useState(initial) {
      const i = index++
      if (!(i in slots)) slots[i] = initial
      return [slots[i], next => {
        slots[i] = typeof next === 'function' ? next(slots[i]) : next
      }]
    },
  }
  const modules = {
    react: hooks,
    'react/jsx-runtime': {jsx: (_, props) => props.value},
    '@react-native-async-storage/async-storage': {removeItem: async () => {}},
    '../services/ujing': {...U, ...ujing},
    '../services/shehuitong': {...S, ...shehuitong},
    '../services/alipay': {
      isAlipayAvailable: () => true,
      payWithAlipay: async () => ({resultStatus:'9000'}),
    },
  }
  const fileName = path.join(root, 'src/state/LaundryProvider.tsx')
  const code = ts.transpileModule(fs.readFileSync(fileName,'utf8'), {
    fileName,
    compilerOptions: {jsx:ts.JsxEmit.ReactJSX, module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, esModuleInterop:true},
  }).outputText
  const exports = {}
  new Function('require','exports','setTimeout',code)(id => modules[id], exports, delay)
  return () => {
    index = 0
    return exports.LaundryProvider({})
  }
}

test('logout during payment confirmation cancels auto-start and stale writes', async () => {
  const writes = []
  let starts = 0, payments = 0, delays = 0
  const order = {orderId:'a', status:'10'}
  const render = laundryHarness({
    loginUjing: async () => ({token:'mock'}),
    saveUjingSession: async session => writes.push(session.token),
    clearUjingSession: async () => writes.push('logout'),
    scanUjingWasher: async () => ({deviceId:'d'}),
    createUjingWasherOrder: async () => order,
    fetchUjingWasherOrder: async () => payments ? {...order, status:'20'} : order,
    getUjingPaymentOrderInfo: async () => { payments++; return 'mock' },
    startUjingWasherOrder: async () => { starts++; return {...order, status:'21'} },
  }, {}, async resolve => {
    if (++delays === 2) await render().ujingLogout()
    resolve()
  })
  await render().ujingLogin('mock','mock')
  await render().ujingScan('mock')
  await render().ujingCreateOrder(1)
  const view = render()
  await Promise.all([view.ujingPayOrder(), view.ujingPayOrder()])
  assert.equal(payments,1)
  assert.equal(delays,2)
  assert.equal(starts,0)
  assert.equal(render().ujingOrder,null)
  assert.equal(render().ujingSession,null)
  assert.equal(writes.at(-1),'logout')
})

test('late wallet refresh cannot restore a logged-out Shehuitong session', async () => {
  let finish, writes = 0
  const render = laundryHarness({}, {
    loginShehuitong: async () => ({phone:'mock',cookies:{}}),
    resolveShehuitongSitePurse: () => new Promise(resolve => { finish = resolve }),
    clearShehuitongSession: async () => {},
    saveShehuitongSession: async () => { writes++ },
  })
  await render().shLogin('mock','mock')
  const refresh = render().shRefreshBalance()
  await render().shLogout()
  finish()
  await refresh
  assert.equal(render().shSession,null)
  assert.equal(writes,1)
})

test('a late device lookup cannot overwrite a manual name or restore a removed washer', async () => {
  let resolveScan
  const device = {deviceId:'washer', createOrderEnabled:true, deviceNo:'', storeName:''}
  const render = laundryHarness({
    loginUjing: async () => ({token:'mock'}),
    saveUjingSession: async () => {},
    scanUjingDevice: async () => device.deviceNo ? new Promise(resolve => { resolveScan = resolve }) : device,
    describeUjingDevice: async () => device,
  }, {})
  const view = render()
  await view.ujingLogin('mock','mock')
  const saved = await view.addUjingDevice('qr')
  await view.renameSavedDevice(saved.id,'My washer')
  device.storeName = 'Store'
  device.deviceNo = '3'
  const first = view.refreshSavedDevices(true)
  resolveScan(device)
  await first
  assert.equal(render().savedDevices[0].name,'My washer')
  const refresh = view.refreshSavedDevices(true)
  await view.removeSavedDevice(saved.id)
  resolveScan(device)
  await refresh
  assert.equal(render().deviceStatuses[saved.id],undefined)
})
