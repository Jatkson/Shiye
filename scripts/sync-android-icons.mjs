import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const source = path.resolve("src-tauri/icons/android");
const target = path.resolve("src-tauri/gen/android/app/src/main/res");
const gradleFile = path.resolve("src-tauri/gen/android/app/build.gradle.kts");
const wrapperFile = path.resolve(
  "src-tauri/gen/android/gradle/wrapper/gradle-wrapper.properties",
);
const gradleZip = path.resolve("gradle-9.9.2-bin.zip");

if (!existsSync(target)) {
  process.exit(0);
}

cpSync(source, target, { recursive: true, force: true });
console.log(`Android launcher icons synced from ${source}`);

if (existsSync(gradleFile)) {
  const original = readFileSync(gradleFile, "utf8");
  const updated = original
    .replace(/compileSdk\s*=\s*\d+/, "compileSdk = 36")
    .replace(/targetSdk\s*=\s*\d+/, "targetSdk = 36");
  if (updated !== original) {
    writeFileSync(gradleFile, updated);
    console.log("Android SDK levels aligned to 36");
  }
}

if (existsSync(wrapperFile) && existsSync(gradleZip)) {
  const localDistribution = `file\\:///${gradleZip.replaceAll("\\", "/")}`;
  const original = readFileSync(wrapperFile, "utf8");
  const updated = original.replace(
    /^distributionUrl=.*$/m,
    `distributionUrl=${localDistribution}`,
  );
  if (updated !== original) {
    writeFileSync(wrapperFile, updated);
    console.log("Gradle wrapper configured to use the local distribution ZIP");
  }
}
