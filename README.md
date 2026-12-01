# PerceptLeap Android

Kotlin、Jetpack Compose 与本地打包的 BlockNote 编辑器。

首次启动时输入你的 PerceptLeap HTTPS 服务器地址，例如 `https://notes.example.com`，然后登录。

安装 Android SDK 及项目所需的 JDK、Node.js 和 pnpm 后，在项目根目录运行：

```sh
pnpm install --frozen-lockfile
pnpm run build:editor
./android/gradlew -p android :composeProbe:assembleProductionRelease
```

APK 位于 `android/composeProbe/build/outputs/apk/production/release/`。本地测试构建使用开发签名。

## 下载

- [Android 安装包](https://github.com/shenmi175/PerceptLeap/raw/refs/heads/android-app/PerceptLeap.apk)
- [Android 源码压缩包](https://github.com/shenmi175/PerceptLeap/raw/refs/heads/android-app/PerceptLeap-Android-source.zip)
