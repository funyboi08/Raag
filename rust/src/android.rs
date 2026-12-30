//! What the Kotlin app calls. Core.kt has the other side of it. A song that plays has a number here, so a call that comes too
//! late finds nothing instead of something that is gone.
#![allow(unsafe_code)] // Only for the names, which Android looks up as they are written.

use crate::kept::Kept;
use crate::lock;
use crate::source::{Listener, Source, suits};
use crate::web::Https;
use jni::objects::{GlobalRef, JByteArray, JClass, JObject, JString, JValue};
use jni::sys::{JNI_FALSE, JNI_TRUE, jboolean, jint, jlong};
use jni::{JNIEnv, JavaVM};
use std::collections::HashMap;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};

struct App { vm: JavaVM, core: GlobalRef, kept: Arc<Kept> }
static APP: OnceLock<App> = OnceLock::new();
static SOURCES: LazyLock<Mutex<HashMap<i64, Arc<Source>>>> = LazyLock::new(Mutex::default);
static NEXT: AtomicI64 = AtomicI64::new(1);

/// Tells the Kotlin app what happens to the song with this number.
struct Ear(i64);
impl Ear {
    fn tell(&self, what: jint, value: jint) {
        let Some(app) = APP.get() else { return };
        let Ok(mut env) = app.vm.attach_current_thread() else { return };
        if env.call_static_method(&app.core, "on", "(JII)V", &[JValue::Long(self.0), JValue::Int(what), JValue::Int(value)]).is_err() { let _ = env.exception_clear(); }
    }
}
impl Listener for Ear {
    fn waits(&self, on: bool) { self.tell(0, on.into()) }
    fn part(&self, percent: u64) { self.tell(1, percent as jint) }
    fn whole(&self, ok: bool) { self.tell(2, ok.into()) }
    fn over(&self) { lock(&SOURCES).remove(&self.0); self.tell(3, 0) }
}

/// A problem in here must not close the app.
fn safe<T>(otherwise: T, f: impl FnOnce() -> Option<T>) -> T { catch_unwind(AssertUnwindSafe(f)).ok().flatten().unwrap_or(otherwise) }
fn kept() -> Option<&'static Arc<Kept>> { APP.get().map(|a| &a.kept) }
fn source(key: jlong) -> Option<Arc<Source>> { lock(&SOURCES).get(&key).cloned() }
fn text(env: &mut JNIEnv, s: &JString) -> Option<String> { env.get_string(s).ok().map(Into::into) }
fn path<'l>(env: &mut JNIEnv<'l>, p: Option<PathBuf>) -> Option<JString<'l>> { env.new_string(p?.to_str()?).ok() }

#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_start<'l>(mut env: JNIEnv<'l>, class: JClass<'l>, home: JString<'l>) -> jboolean {
    safe(JNI_FALSE, || {
        if APP.get().is_some() { return Some(JNI_TRUE) }
        let home = text(&mut env, &home)?;
        let app = App { vm: env.get_java_vm().ok()?, core: env.new_global_ref(class).ok()?, kept: Kept::new(Path::new(&home), Arc::new(Https::default())) };
        let _ = APP.set(app);
        Some(JNI_TRUE)
    })
}

// Songs

#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_song<'l>(mut env: JNIEnv<'l>, _: JClass<'l>, id: JString<'l>) -> JString<'l> {
    safe(JString::default(), || { let id = text(&mut env, &id)?; path(&mut env, kept()?.song(&id)) })
}
#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_dropSong<'l>(mut env: JNIEnv<'l>, _: JClass<'l>, id: JString<'l>) {
    safe((), || { kept()?.drop_song(&text(&mut env, &id)?); Some(()) })
}
#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_forget<'l>(mut env: JNIEnv<'l>, _: JClass<'l>, id: JString<'l>) {
    safe((), || { kept()?.forget(&text(&mut env, &id)?); Some(()) })
}

#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_suits<'l>(mut env: JNIEnv<'l>, _: JClass<'l>, address: JString<'l>) -> jboolean {
    safe(JNI_FALSE, || Some(suits(&text(&mut env, &address)?).into()))
}
/// The number of a song from the web, or 0.
#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_open<'l>(mut env: JNIEnv<'l>, _: JClass<'l>, id: JString<'l>, address: JString<'l>) -> jlong {
    safe(0, || {
        let (id, address) = (text(&mut env, &id)?, text(&mut env, &address)?);
        let key = NEXT.fetch_add(1, Ordering::Relaxed);
        let s = kept()?.open(&id, &address, Arc::new(Ear(key)));
        lock(&SOURCES).insert(key, s);
        Some(key)
    })
}
/// How many bytes are in the buffer now, -1 at the end of the song, or -2 when there is a problem.
#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_read<'l>(env: JNIEnv<'l>, _: JClass<'l>, key: jlong, position: jlong, buffer: JByteArray<'l>, offset: jint, size: jint) -> jint {
    safe(-2, || {
        let (position, size) = (u64::try_from(position).ok()?, usize::try_from(size).ok()?);
        if size == 0 { return Some(0) }
        let mut well = true;
        let n = source(key)?.read(position, size, |at, piece| well &= env.set_byte_array_region(&buffer, offset + at as jint, bytemuck::cast_slice(piece)).is_ok()).ok()?;
        well.then_some(if n == 0 { -1 } else { n as jint })
    })
}
#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_begin(_: JNIEnv, _: JClass, key: jlong) { safe((), || { source(key)?.begin(); Some(()) }) }
#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_keep(_: JNIEnv, _: JClass, key: jlong, more: jboolean) -> jboolean { safe(JNI_TRUE, || Some(source(key)?.keep(more == JNI_TRUE).into())) }
#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_download(_: JNIEnv, _: JClass, key: jlong) -> jboolean { safe(JNI_FALSE, || Some(source(key)?.download().into())) }
#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_cut(_: JNIEnv, _: JClass, key: jlong) -> jboolean { safe(JNI_FALSE, || Some(source(key)?.cut().into())) }
#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_close(_: JNIEnv, _: JClass, key: jlong) { safe((), || { source(key)?.close(); Some(()) }) }
#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_stop(_: JNIEnv, _: JClass, key: jlong) { safe((), || { source(key)?.stop(); Some(()) }) }

// Covers

#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_coverFile<'l>(mut env: JNIEnv<'l>, _: JClass<'l>, address: JString<'l>) -> JString<'l> {
    safe(JString::default(), || { let a = text(&mut env, &address)?; path(&mut env, kept()?.cover_file(&a)) })
}
fn bytes<'l>(env: &JNIEnv<'l>, data: Option<Vec<u8>>) -> Option<JByteArray<'l>> { env.byte_array_from_slice(&data?).ok() }
#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_cover<'l>(mut env: JNIEnv<'l>, _: JClass<'l>, address: JString<'l>) -> JByteArray<'l> {
    safe(JObject::null().into(), || { let a = text(&mut env, &address)?; bytes(&env, kept()?.cover(&a)) })
}
#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_made<'l>(mut env: JNIEnv<'l>, _: JClass<'l>, name: JString<'l>) -> JByteArray<'l> {
    safe(JObject::null().into(), || { let n = text(&mut env, &name)?; bytes(&env, kept()?.made(&n)) })
}
#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_keepMade<'l>(mut env: JNIEnv<'l>, _: JClass<'l>, name: JString<'l>, data: JByteArray<'l>) {
    safe((), || { let n = text(&mut env, &name)?; kept()?.keep_made(&n, &env.convert_byte_array(&data).ok()?); Some(()) })
}

// Settings, Storage

#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_songsSize(_: JNIEnv, _: JClass) -> jlong { safe(0, || Some(kept()?.songs_size() as jlong)) }
#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_coversSize(_: JNIEnv, _: JClass) -> jlong { safe(0, || Some(kept()?.covers_size() as jlong)) }
#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_clearSongs(_: JNIEnv, _: JClass) { safe((), || { kept()?.clear_songs(); Some(()) }) }
#[unsafe(no_mangle)]
extern "system" fn Java_app_raag_player_Core_clearCovers(_: JNIEnv, _: JClass) { safe((), || { kept()?.clear_covers(); Some(()) }) }
