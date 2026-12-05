plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}
android {
    namespace = "com.stokka.handheld"
    compileSdk = 34
    defaultConfig {
        applicationId = "com.stokka.handheld"
        minSdk = 24
        targetSdk = 34
        versionCode = 1
        versionName = "0.1"
        // Where the handheld screen lives. Change this to your own address.
        buildConfigField("String", "STOKKA_URL", "\"https://example.invalid/handheld\"")
    }
    buildFeatures { buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}
