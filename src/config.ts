/** 应用名称与标语 */
export const APP_NAME = '湖工通'
export const APP_TAGLINE = '课表 · 水电 · 生活 · 服务大厅'

/** 主页、公告读写和 GitHub 更新必须使用同一仓库。 */
const UPSTREAM_REPO = 'Hiroshi2233/hugongtong'
export const PROJECT_REPO = (process.env.EXPO_PUBLIC_PROJECT_REPO ?? '').trim() || UPSTREAM_REPO
if (!/^[\w-]+\/[\w.-]+$/.test(PROJECT_REPO) || /\/\.{1,2}$/.test(PROJECT_REPO)) {
  throw new Error('EXPO_PUBLIC_PROJECT_REPO 应为 GitHub 的 owner/repository')
}
export const PROJECT_URL = `https://github.com/${PROJECT_REPO}`

/** 未配置时仅上游使用原静态清单。显式留空可关闭静态通道。 */
export const UPDATE_BASE_URL = process.env.EXPO_PUBLIC_UPDATE_URL?.trim() ??
  (PROJECT_REPO === UPSTREAM_REPO ? 'https://hugongtong-update-98k0ohsdfxs.qoder.zone' : '')

/** GitHub 加速镜像（按实测速度排序，第三方公益节点，失败会自动切换下一个） */
export const GITHUB_MIRROR_PREFIXES = [
  'https://xsadwsd.kdns.fr/',
  'https://tvv.tw/',
  'https://fastgit.cc/',
  'https://github.ednovas.xyz/',
  'https://gh-proxy.org/',
  'https://ghproxy.net/',
  'https://gh-proxy.com/',
]
