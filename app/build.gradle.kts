plugins {
  alias(libs.plugins.android.application)
  alias(libs.plugins.compose.compiler)
  alias(libs.plugins.kotlin.serialization)
  alias(libs.plugins.google.services)
}

android {
  namespace = "com.example.elevate"
  compileSdk = 36
  defaultConfig {
    applicationId = "com.elevate.app"
    minSdk = 26
    targetSdk = 36
    versionCode = 1
    versionName = "1.0"
  }

  signingConfigs {
    create("release") {
      storeFile = rootProject.file("release.keystore")
      storePassword = "elevate2026"
      keyAlias = "elevate_release"
      keyPassword = "elevate2026"
    }
  }

  buildTypes {
    release {
      signingConfig = signingConfigs.getByName("release")
      isMinifyEnabled = true
      isShrinkResources = true
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
    }
  }
  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
  buildFeatures {
    compose = true
    aidl = false
    buildConfig = true
    resValues = true
    shaders = false
  }

  flavorDimensions += "tenant"
  productFlavors {
    val tenantsDir = rootProject.file("tenants")
    val tenantDirs = tenantsDir.listFiles()
      ?.filter { it.isDirectory && !it.name.startsWith("_") && File(it, "tenant.json").exists() }
      ?: emptyList()

    if (tenantDirs.isEmpty()) {
      create("elevatePrimary") {
        dimension = "tenant"
        applicationId = "com.elevate.app"
        resValue("string", "app_name", "Elevate")
        buildConfigField("String", "INSTITUTE_ID", "\"ws_primary\"")
        buildConfigField("String", "INSTITUTE_NAME", "\"Elevate\"")
        buildConfigField("String", "PRIMARY_COLOR_HEX", "\"#0B57D0\"")
        buildConfigField("String", "SECONDARY_COLOR_HEX", "\"#0EA5E9\"")
      }
    } else {
      tenantDirs.forEach { dir ->
        val cfg = groovy.json.JsonSlurper().parse(File(dir, "tenant.json")) as Map<*, *>
        val flavorName = cfg["flavorName"].toString()
        val appName = cfg["appName"].toString()
        val appId = cfg["applicationId"].toString()
        val instituteId = cfg["instituteId"].toString()
        val ownerEmail = (cfg["ownerEmail"] ?: "sanju3456k@gmail.com").toString()
        val primaryHex = (cfg["primaryColorHex"] ?: "#0B57D0").toString()
        val secondaryHex = (cfg["secondaryColorHex"] ?: "#0EA5E9").toString()

        create(flavorName) {
          dimension = "tenant"
          applicationId = appId
          resValue("string", "app_name", appName)
          buildConfigField("String", "INSTITUTE_ID", "\"$instituteId\"")
          buildConfigField("String", "INSTITUTE_NAME", "\"$appName\"")
          buildConfigField("String", "OWNER_EMAIL", "\"$ownerEmail\"")
          buildConfigField("String", "PRIMARY_COLOR_HEX", "\"$primaryHex\"")
          buildConfigField("String", "SECONDARY_COLOR_HEX", "\"$secondaryHex\"")
        }
      }
    }
  }

  packaging {
    resources {
      excludes += "/META-INF/{AL2.0,LGPL2.1}"
    }
  }
}

kotlin {
  jvmToolchain(17)
}

dependencies {
  val composeBom = platform(libs.androidx.compose.bom)
  implementation(composeBom)
  androidTestImplementation(composeBom)

  // Core Android dependencies
  implementation(libs.androidx.core.ktx)
  implementation(libs.androidx.lifecycle.runtime.ktx)
  implementation(libs.androidx.activity.compose)

  // Arch Components
  implementation(libs.androidx.lifecycle.runtime.compose)
  implementation(libs.androidx.lifecycle.viewmodel.compose)

  // Compose
  implementation(libs.androidx.compose.ui)
  implementation(libs.androidx.compose.ui.tooling.preview)
  implementation(libs.androidx.compose.material3)
  implementation(libs.androidx.compose.material.icons.extended)
  // Tooling
  debugImplementation(libs.androidx.compose.ui.tooling)
  // Instrumented tests
  androidTestImplementation(libs.androidx.compose.ui.test.junit4)
  debugImplementation(libs.androidx.compose.ui.test.manifest)

  // Local tests: jUnit, coroutines, Android runner
  testImplementation(libs.junit)
  testImplementation(libs.kotlinx.coroutines.test)

  // Instrumented tests: jUnit rules and runners
  androidTestImplementation(libs.androidx.test.core)
  androidTestImplementation(libs.androidx.test.ext.junit)
  androidTestImplementation(libs.androidx.test.runner)
  androidTestImplementation(libs.androidx.test.espresso.core)

  // Navigation
  implementation(libs.androidx.navigation3.ui)
  implementation(libs.androidx.navigation3.runtime)
  implementation(libs.androidx.lifecycle.viewmodel.navigation3)

  // Media3 & ExoPlayer
  implementation(libs.androidx.media3.exoplayer)
  implementation(libs.androidx.media3.ui)
  implementation(libs.androidx.media3.common)

  // CameraX OMR Scanner
  implementation(libs.androidx.camera.core)
  implementation(libs.androidx.camera.camera2)
  implementation(libs.androidx.camera.lifecycle)
  implementation(libs.androidx.camera.view)

  // Firebase (Matching Web App mock-math-test backend)
  implementation(platform(libs.firebase.bom))
  implementation(libs.firebase.firestore)
  implementation(libs.firebase.auth)
  implementation("com.google.android.gms:play-services-auth:21.3.0")

  // Image loading
  implementation(libs.coil.compose)
}
