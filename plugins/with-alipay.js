// Official Maven dependency, no bundled SDK binaries, credentials or signing data.
const { withAppBuildGradle, withMainApplication, withDangerousMod } = require('@expo/config-plugins')
const fs = require('node:fs')
const path = require('node:path')

const SDK_COORDINATE = 'com.alipay.sdk:alipaysdk-android:15.8.43'
const PACKAGE_CLASS = 'com.hugongtong.pay.HgtAlipayPackage'

module.exports = function withAlipay(config) {
  config = withAppBuildGradle(config, (config) => {
    if (config.modResults.contents.includes(SDK_COORDINATE)) return config
    if (!/\bdependencies\s*\{/.test(config.modResults.contents)) throw new Error('支付宝 SDK：未找到 app dependencies 块')
    config.modResults.contents = config.modResults.contents.replace(
      /\bdependencies\s*\{/,
      (match) => `${match}\n    implementation("${SDK_COORDINATE}")`,
    )
    return config
  })
  config = withMainApplication(config, (config) => {
    if (config.modResults.contents.includes(PACKAGE_CLASS)) return config
    const anchor = /PackageList\(this\)\.packages\.apply\s*\{/
    if (!anchor.test(config.modResults.contents)) throw new Error('支付宝 SDK：未找到 Expo ReactPackage 注册位置')
    config.modResults.contents = config.modResults.contents.replace(anchor, (match) => `${match}\n              add(${PACKAGE_CLASS}())`)
    return config
  })
  return withDangerousMod(config, ['android', async (config) => {
    const src = path.join(config.modRequest.projectRoot, 'native', 'alipay')
    const dest = path.join(config.modRequest.platformProjectRoot, 'app', 'src', 'main', 'java', 'com', 'hugongtong', 'pay')
    fs.mkdirSync(dest, { recursive: true })
    for (const name of ['HgtAlipayModule.java', 'HgtAlipayPackage.java']) {
      fs.copyFileSync(path.join(src, name), path.join(dest, name))
    }
    return config
  }])
}
