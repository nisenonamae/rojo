plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val run = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()

android {
    namespace = "com.nisenonamae.rojo"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.nisenonamae.rojo"
        minSdk = 26
        targetSdk = 34
        versionCode = run
        versionName = "0.1.$run"
    }

    // 同じ鍵で署名しておくと、更新のたびにアンインストールしなくて済む
    signingConfigs {
        create("rojo") {
            storeFile = file("rojo.keystore")
            storePassword = "rojorojo"
            keyAlias = "rojo"
            keyPassword = "rojorojo"
        }
    }
    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("rojo")
        }
        getByName("debug") {
            signingConfig = signingConfigs.getByName("rojo")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

// 画面は PC の拡張機能と同じもの（extension/app.html）。オフライン用の控えとしてアプリにも入れる
val copyUi by tasks.registering(Copy::class) {
    from(rootProject.file("../extension")) { include("app.html", "app.js", "lists.js", "icons.js", "rules.js", "live.js", "yt.js") }
    into(layout.buildDirectory.dir("uiAssets/app"))
}
android.sourceSets.getByName("main").assets.srcDir(layout.buildDirectory.dir("uiAssets"))
tasks.named("preBuild") { dependsOn(copyUi) }

dependencies {
    implementation("dev.rikka.shizuku:api:13.1.5")
    implementation("dev.rikka.shizuku:provider:13.1.5")
}
