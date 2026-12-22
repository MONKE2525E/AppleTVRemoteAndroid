plugins {
    kotlin("jvm")
}

kotlin {
    jvmToolchain(21)
}

dependencies {
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.10.1")
    implementation("org.bouncycastle:bcprov-jdk18on:1.80")

    testImplementation(kotlin("test"))
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.10.1")
    // Opus for tools/speaker-sync. The app uses the encoder built into Android.
    testImplementation("io.github.jaredmdobson:concentus:1.0.2")
}

tasks.test {
    useJUnitPlatform()
    testLogging { showStandardStreams = true }
}

// Everything the speaker sync rig needs to run outside Gradle. See tools/speaker-sync.
tasks.register<Sync>("speakerRig") {
    from(tasks.testClasses.map { sourceSets.test.get().output }) { into("classes") }
    from(tasks.classes.map { sourceSets.main.get().output }) { into("classes") }
    from(configurations.testRuntimeClasspath) { into("lib") }
    into(layout.buildDirectory.dir("speaker-rig"))
}
