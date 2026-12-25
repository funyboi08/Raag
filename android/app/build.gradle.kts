plugins { id("com.android.application") }

android {
    namespace = "app.raag.player"
    compileSdk = 36
    defaultConfig {
        applicationId = "app.raag.player"
        minSdk = 29
        targetSdk = 36
        versionCode = 10
        versionName = "1.5.1"
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            // Signed with this Mac's debug key so it installs straight away. Use your own key for the Play Store.
            signingConfig = signingConfigs.getByName("debug")
        }
    }
    buildFeatures { buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    // The interface is built once by Vite and shared with the Mac app.
    sourceSets.getByName("main").assets.directories.add("../../web/dist")
}

dependencies { implementation("androidx.webkit:webkit:1.18.0") }
