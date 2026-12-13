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

dependencies {
    implementation("dev.rikka.shizuku:api:13.1.5")
    implementation("dev.rikka.shizuku:provider:13.1.5")
}
