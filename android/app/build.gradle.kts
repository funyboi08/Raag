plugins { id("com.android.application") }

android {
    namespace = "app.raag.player"
    compileSdk = 36
    ndkVersion = "30.0.16248370"
    defaultConfig {
        applicationId = "app.raag.player"
        minSdk = 29
        targetSdk = 36
        versionCode = 15
        versionName = "1.7.3"
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Signed with this Mac's debug key so it installs straight away. Use your own key for the Play Store.
            signingConfig = signingConfigs.getByName("debug")
        }
    }
    buildFeatures { buildConfig = true }
    // Rust is in here once for each kind of phone. Packed, the app is less than half as large to download.
    packaging.jniLibs.useLegacyPackaging = true
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    // The interface is built once by Vite and shared with the Mac app.
    sourceSets.getByName("main").assets.directories.add("../../web/dist")
    sourceSets.getByName("main").jniLibs.directories.add("../../rust/target/android")
}

// What runs behind the screen is in Rust. Cargo knows by itself what has changed.
val buildRust by tasks.registering(Exec::class) {
    commandLine("bash", rootDir.resolve("../scripts/build-rust.sh").path)
    inputs.files(fileTree("../../rust") { include("src/**", "Cargo.toml", "Cargo.lock") }, "../../scripts/build-rust.sh")
    outputs.dir("../../rust/target/android")
}
tasks.named("preBuild") { dependsOn(buildRust) }

dependencies { implementation("androidx.webkit:webkit:1.18.0") }
