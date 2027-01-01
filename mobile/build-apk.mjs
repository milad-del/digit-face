// Builds the Android APK with the JDK bundled in Android Studio and the Android SDK.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const androidDir = join(here, 'android');
const studio = 'C:/Program Files/Android/Android Studio/jbr';
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || 'C:/Users/SONIC/AppData/Local/Android/Sdk';
const env = { ...process.env };
if (existsSync(studio)) env.JAVA_HOME = studio;
env.ANDROID_HOME = sdk;
env.ANDROID_SDK_ROOT = sdk;
const win = process.platform === 'win32';
const gradle = join(androidDir, win ? 'gradlew.bat' : 'gradlew');
const task = process.argv[2] || 'assembleRelease';
const r = spawnSync(gradle, [task, ...process.argv.slice(3)], { cwd: androidDir, env, stdio: 'inherit', shell: win });
process.exit(r.status ?? 1);
