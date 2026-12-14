// The Galaxy shell: the web screen (public/), the brain (ondevice/*.js) and assemble (api/analyze.js) run unchanged in a
// WebView; only reading the photo (ML Kit) and asking the on-device model (Gemini Nano) are native.
plugins {
    id("com.android.application") version "9.5.3"
}

android {
    namespace = "app.onsori"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.onsori"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    // why: the default pattern also drops folders starting with "_" (<dir>_*), and bridge.js loads the brain from /_od/
    androidResources {
        ignoreAssetsPattern = "!.svn:!.git:!.ds_store:!*.scc:.*:!CVS:!thumbs.db:!picasa.ini:!*~"
    }
}

dependencies {
    implementation("androidx.activity:activity-ktx:1.13.0")
    implementation("androidx.webkit:webkit:1.18.0")
    implementation("com.google.mlkit:text-recognition-korean:16.0.1") // bundled: the model ships in the APK, nothing is downloaded
    implementation("com.google.mlkit:genai-prompt:1.0.0")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
}

/** Copies what the app serves into assets/web/: public/ at the top, the brain and the bridge under _od/ (as ondevice/apple/stage_web.sh). */
abstract class StageWeb : DefaultTask() {
    @get:InputDirectory abstract val site: DirectoryProperty
    @get:InputFiles abstract val brain: ConfigurableFileCollection
    @get:InputFile abstract val server: RegularFileProperty
    @get:OutputDirectory abstract val out: DirectoryProperty
    @get:Inject abstract val fs: FileSystemOperations

    @TaskAction
    fun stage() {
        fs.sync {
            into(out)
            from(site) { into("web"); exclude("**/.*", "**/.*/**") } // no tool state (.omc) in the app
            from(brain) { into("web/_od") }
            from(server) { into("web/_od/api") }
        }
    }
}

val repo = layout.projectDirectory.dir("../..")
val stageWeb = tasks.register<StageWeb>("stageWeb") {
    site.set(repo.dir("public"))
    brain.from(repo.file("ondevice/pipeline.js"), repo.file("ondevice/scam_rules.json"), repo.file("ondevice/bridge.js"))
    server.set(repo.file("api/analyze.js"))
}

// why: generated assets stay in build/, so the copies never land in git and are rebuilt whenever public/ changes
androidComponents {
    onVariants { variant -> variant.sources.assets?.addGeneratedSourceDirectory(stageWeb, StageWeb::out) }
}
