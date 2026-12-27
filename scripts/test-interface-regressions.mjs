import assert from 'node:assert/strict'
import test from 'node:test'
import { createMigratedSecretStore } from '../src/utils/secretMigration.ts'
import { requestText, RequestTimeoutError } from '../src/utils/http.ts'
import { isHbeuPortalUrl, isEhallLoggedUrl, isWashpayerUrl, makeHbeuAppUrl, pickHbeuWebsite, replacePortalToken, parseWebUrl } from '../src/utils/serviceLinks.ts'
import { isSameRelease, isValidReleaseIdentity, normalizeUpdateSha256, isGithubReleaseAsset } from '../src/utils/updateIntegrity.ts'

test('upstream builds keep their channels and a fork never inherits upstream downloads', async (t) => {
  const keys = ['EXPO_PUBLIC_PROJECT_REPO', 'EXPO_PUBLIC_UPDATE_URL']
  for (const key of keys) {
    const original = process.env[key]
    t.after(() => {
      if (original === undefined) delete process.env[key]
      else process.env[key] = original
    })
    delete process.env[key]
  }
  const upstream = await import('../src/config.ts?upstream')
  assert.equal(upstream.PROJECT_REPO, 'Hiroshi2233/hugongtong')
  assert.match(upstream.UPDATE_BASE_URL, /^https:\/\/hugongtong-update-.*\.qoder\.zone$/)
  process.env.EXPO_PUBLIC_UPDATE_URL = ''
  assert.equal((await import('../src/config.ts?github-only')).UPDATE_BASE_URL, '')
  delete process.env.EXPO_PUBLIC_UPDATE_URL
  process.env.EXPO_PUBLIC_PROJECT_REPO = ' another/fork '
  const fork = await import('../src/config.ts?fork')
  assert.equal(fork.PROJECT_URL, 'https://github.com/another/fork')
  assert.equal(fork.UPDATE_BASE_URL, '')
  process.env.EXPO_PUBLIC_PROJECT_REPO = 'owner/..'
  await assert.rejects(import('../src/config.ts?invalid'), /owner\/repository/)
})

test('directory fallback accepts alternate website field', () => {
  assert.equal(pickHbeuWebsite({website:'javascript:alert(1)',webAppWebsite:'/service'}),'https://hghxyx.hbeu.edu.cn/service')
  assert.equal(pickHbeuWebsite({website:'',webAppWebsite:'https://example.com/menu'}),'https://example.com/menu')
  assert.equal(pickHbeuWebsite({website:'file:///local'}),'')
})
test('portal token sent only to exact official HTTPS origin', () => {
  for (const raw of ['https://hghxyx.hbeu.edu.cn.evil.example/a','http://hghxyx.hbeu.edu.cn/a','https://evil.example/a','https://hghxyx.hbeu.edu.cn:444/a','//evil.example/a']) {
    assert.ok(!makeHbeuAppUrl(raw,1,'test-secret').includes('test-secret'))
    assert.equal(isHbeuPortalUrl(raw),false)
  }
  assert.equal(parseWebUrl('https://hghxyx.hbeu.edu.cn@evil.example'),null)
  const url = new URL(makeHbeuAppUrl('/app?synjones-auth=old&x=1',12,'a+b'))
  assert.deepEqual(url.searchParams.getAll('synjones-auth'),['a+b'])
  assert.equal(url.searchParams.get('x'),'1')
  assert.equal(url.searchParams.get('appId'),'12')
})
test('fee app keeps canonical path and fee item', () => {
  const url = new URL(makeHbeuAppUrl('/charge/feeitem/toAppitem?feeitemid=81',undefined,'example'))
  assert.equal(url.pathname,'/charge-app/')
  assert.equal(url.searchParams.get('id'),'81')
  assert.equal(url.searchParams.get('token'),'example')
})
test('after-login redirect cannot leak token', () => {
  assert.equal(replacePortalToken('https://evil.example/?token=__HGT_TOKEN__','secret'),null)
  assert.equal(new URL(replacePortalToken('https://hghxyx.hbeu.edu.cn/app?token=__HGT_TOKEN__','a+b')).searchParams.get('token'),'a+b')
})
test('login callback origins are strictly scoped', () => {
  assert.ok(isEhallLoggedUrl('https://ehall.hbeu.edu.cn/home'))
  for (const v of ['https://ehall.hbeu.edu.cn/login','https://ehall.hbeu.edu.cn.evil.test/home','http://ehall.hbeu.edu.cn/home','https://ehall.hbeu.edu.cn:444/home']) assert.ok(!isEhallLoggedUrl(v))
  assert.ok(isWashpayerUrl('https://www.washpayer.com/checkout'))
  for(const v of ['https://washpayer.com.evil.test','https://notwashpayer.com','http://washpayer.com','https://washpayer.com:444']) assert.ok(!isWashpayerUrl(v))
})
test('HTTP reads body and reports a hung response', async () => {
  const ok = await requestText('https://example.invalid',{},100,async()=>new Response('hello'))
  assert.equal(ok.text,'hello')
  const hang = async (_,init) => ({text:()=>new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true}))})
  await assert.rejects(requestText('https://example.invalid',{},10,hang),RequestTimeoutError)
})
test('HTTP forwards external cancellation without treating it as timeout', async () => {
  const c = new AbortController()
  const hang = async (_,init) => new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(new Error('cancelled')),{once:true}))
  const pending=requestText('https://example.invalid',{signal:c.signal},1000,hang)
  c.abort()
  await assert.rejects(pending,/cancelled/)
})
function storage(entries={}) {
  const map = new Map(Object.entries(entries))
  return {map,getItem:async(k)=>map.get(k)??null,setItem:async(k,v)=>{map.set(k,v)},removeItem:async(k)=>{map.delete(k)}}
}
test('secret migration securely copies old token then removes plaintext', async () => {
  const old=storage({x:'legacy'}),secure=storage()
  const s=createMigratedSecretStore(secure,old)
  assert.equal(await s.getItem('x'),'legacy')
  assert.equal(secure.map.get('x'),'legacy')
  assert.ok(!old.map.has('x'))
  await s.setItem('x','new')
  assert.equal(await s.getItem('x'),'new')
  assert.ok(!old.map.has('x'))
  await s.removeItem('x')
  assert.equal(await s.getItem('x'),null)
})
test('failed secure migration preserves old token; never writes new token in cleartext', async () => {
  const old=storage({x:'legacy'}),secure=storage()
  secure.setItem=async()=>{throw Error('secure storage unavailable')}
  const s=createMigratedSecretStore(secure,old)
  assert.equal(await s.getItem('x'),null) // fail closed when secure migration fails
  await assert.rejects(s.setItem('x','new'))
  assert.equal(old.map.get('x'),'legacy')
})
test('queued logout cannot be overwritten by pending migration', async () => {
  const old=storage({x:'legacy'}),secure=storage()
  const s=createMigratedSecretStore(secure,old)
  const read=s.getItem('x'),logout=s.removeItem('x')
  await Promise.all([read,logout])
  assert.equal(await s.getItem('x'),null)
})
const digest='a'.repeat(64)
const release={versionCode:38,versionName:'1.1.1',sha256:digest,size:123}
test('release metadata requires valid version and digest', () => {
  assert.ok(isValidReleaseIdentity(release))
  assert.equal(normalizeUpdateSha256('sha256:'+digest.toUpperCase()),digest)
  for (const override of [{versionCode:0},{versionName:'latest'},{sha256:''},{sha256:'xyz'},{size:-1}]) assert.ok(!isValidReleaseIdentity({...release,...override}))
})
test('a mirror cannot change APK identity', () => {
  assert.ok(isSameRelease(release,{...release}))
  assert.ok(!isSameRelease(release,{...release,sha256:'b'.repeat(64)}))
  assert.ok(!isSameRelease(release,{...release,versionCode:39}))
  assert.ok(!isSameRelease(release,{...release,size:124}))
})
test('GitHub release downloads must belong to exact fork and release', () => {
  const path='/shixiaoheia/hugongtong/releases/download/v1.1.1/app.apk'
  assert.ok(isGithubReleaseAsset('https://github.com'+path,'shixiaoheia/hugongtong','v1.1.1','app.apk'))
  for(const base of ['http://github.com','https://github.com.evil.test','https://evil.test']) assert.ok(!isGithubReleaseAsset(base+path,'shixiaoheia/hugongtong','v1.1.1','app.apk'))
  assert.ok(!isGithubReleaseAsset('https://github.com'+path.replace('shixiaoheia','Hiroshi2233'),'shixiaoheia/hugongtong','v1.1.1','app.apk'))
})

test('failed secure deletion cannot resurrect a logged-out account after restart', async () => {
  const old=storage(),secure=storage({x:'old-account'})
  secure.removeItem=async()=>{throw Error('delete failed')}
  const first=createMigratedSecretStore(secure,old)
  await first.removeItem('x')
  const restarted=createMigratedSecretStore(secure,old)
  assert.equal(await restarted.getItem('x'),null)
  await restarted.setItem('x','new-account')
  assert.equal(await restarted.getItem('x'),'new-account')
})
test('transient secure read failure never overwrites new token with stale plaintext', async () => {
  const old=storage({x:'stale'}),secure=storage({x:'current'})
  const real=secure.getItem
  let fail=true
  secure.getItem=async(k)=>{if(fail){fail=false;throw Error('unavailable')}return real(k)}
  const s=createMigratedSecretStore(secure,old)
  assert.equal(await s.getItem('x'),null)
  assert.equal(secure.map.get('x'),'current')
  assert.equal(await s.getItem('x'),'current')
  assert.ok(!old.map.has('x'))
})
test('failed marker and secret deletion is reported explicitly', async () => {
  const old=storage(), secure=storage({x:'old'})
  old.setItem=async()=>{throw Error('marker failed')}
  secure.removeItem=async()=>{throw Error('delete failed')}
  const s=createMigratedSecretStore(secure,old)
  await assert.rejects(s.removeItem('x'),/无法确认/)
  assert.equal(await s.getItem('x'),null)
})
