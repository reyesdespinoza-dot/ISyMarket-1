/* SB4 apiprobe: benign API/ABI probe for an OS personality (EXPERIMENTAL, local only).
 * One source, two builds: PE32 (Win32 kernel32 only, -nostdlib) and a static Linux baseline (POSIX).
 * Emits ONE JSON line: {"probe":"apiprobe/v0","os":...,"checks":{name:{"ok":bool,...}}}.
 * It reads/writes only its own temp file and memory; no network, no host paths, no arguments accepted.
 * On Win32 every API is resolved with GetProcAddress, so a missing export is reported as
 * "missing" instead of aborting the load: the output IS the coverage report. */
#ifdef _WIN32
#include <windows.h>
#else
#define _GNU_SOURCE
#include <pthread.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/utsname.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>
#endif

/* ---------- tiny output buffer (no libc formatting on Win32) ---------- */
static char OBUF[8192];
static unsigned OBUFN;
static void put(const char *s) { while (*s && OBUFN < sizeof OBUF - 2) OBUF[OBUFN++] = *s++; }
static void putu(unsigned v) { /* 32-bit only: no __umoddi3 in the -nostdlib PE32 build */
  char b[24]; int i = 0;
  do { b[i++] = (char)('0' + v % 10); v /= 10; } while (v);
  while (i) { char c[2] = { b[--i], 0 }; put(c); }
}
static void puts_json(const char *s) { /* only [A-Za-z0-9 ._:/\\-] kept, rest -> '?' */
  put("\"");
  for (; *s; s++) {
    char c = *s;
    if (c == '\\') { put("\\\\"); continue; }
    int okc = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == ' ' ||
              c == '.' || c == '_' || c == ':' || c == '/' || c == '-';
    char t[2] = { okc ? c : '?', 0 }; put(t);
  }
  put("\"");
}
static int first = 1;
static void check_begin(const char *name, int ok) {
  put(first ? "" : ","); first = 0;
  puts_json(name); put(":{\"ok\":"); put(ok ? "true" : "false");
}
static void kv_u(const char *k, unsigned v) { put(",\""); put(k); put("\":"); putu(v); }
static void kv_s(const char *k, const char *v) { put(",\""); put(k); put("\":"); puts_json(v); }
static void check_end(void) { put("}"); }

#define WORKERS 4
#define PER 250000u
#define MEMSZ (16u << 20)
static const char PAYLOAD[] = "isymarket-sb4-apiprobe-payload-0123456789";

#ifdef _WIN32
/* ---------------- Win32 personality ---------------- */
/* -nostdlib: the compiler may still emit calls to these two; keep them local (no msvcrt import). */
void *memset(void *d, int c, size_t n) { unsigned char *p = d; while (n--) *p++ = (unsigned char)c; return d; }
void *memcpy(void *d, const void *s, size_t n) { unsigned char *p = d; const unsigned char *q = s; while (n--) *p++ = *q++; return d; }
typedef DWORD (WINAPI *PGetTempPathA)(DWORD, LPSTR);
typedef BOOL (WINAPI *PGetVersionExA)(LPOSVERSIONINFOA);
typedef DWORD (WINAPI *PGetVersion)(void);
typedef void (WINAPI *PGetSystemInfo)(LPSYSTEM_INFO);
typedef BOOL (WINAPI *PGlobalMemoryStatusEx)(LPMEMORYSTATUSEX);
typedef LPVOID (WINAPI *PVirtualAlloc)(LPVOID, SIZE_T, DWORD, DWORD);
typedef BOOL (WINAPI *PVirtualFree)(LPVOID, SIZE_T, DWORD);
typedef HANDLE (WINAPI *PGetProcessHeap)(void);
typedef LPVOID (WINAPI *PHeapAlloc)(HANDLE, DWORD, SIZE_T);
typedef BOOL (WINAPI *PHeapFree)(HANDLE, DWORD, LPVOID);
typedef HANDLE (WINAPI *PCreateFileA)(LPCSTR, DWORD, DWORD, LPSECURITY_ATTRIBUTES, DWORD, DWORD, HANDLE);
typedef BOOL (WINAPI *PWriteFile)(HANDLE, LPCVOID, DWORD, LPDWORD, LPOVERLAPPED);
typedef BOOL (WINAPI *PReadFile)(HANDLE, LPVOID, DWORD, LPDWORD, LPOVERLAPPED);
typedef BOOL (WINAPI *PCloseHandle)(HANDLE);
typedef BOOL (WINAPI *PDeleteFileA)(LPCSTR);
typedef DWORD (WINAPI *PGetFileSize)(HANDLE, LPDWORD);
typedef DWORD (WINAPI *PGetLastError)(void);
typedef HANDLE (WINAPI *PCreateThread)(LPSECURITY_ATTRIBUTES, SIZE_T, LPTHREAD_START_ROUTINE, LPVOID, DWORD, LPDWORD);
typedef DWORD (WINAPI *PWaitForSingleObject)(HANDLE, DWORD);
typedef BOOL (WINAPI *PGetExitCodeThread)(HANDLE, LPDWORD);
typedef LONG (WINAPI *PInterlockedExchangeAdd)(LONG volatile *, LONG);
typedef DWORD (WINAPI *PGetCurrentThreadId)(void);
typedef HANDLE (WINAPI *PGetStdHandle)(DWORD);

static HMODULE K;
/* Win32 contract: GetProcAddress returns NULL for an unknown export. A personality that returns a
 * catch-all stub instead would make the probe call an unimplemented API with the wrong calling
 * convention, so the address it returns for a name that cannot exist is recorded and treated as missing. */
static FARPROC STUB;
static unsigned g_missing;
static FARPROC sym(const char *n) {
  FARPROC f = K ? GetProcAddress(K, n) : 0;
  if (!f || (STUB && f == STUB)) { g_missing++; return 0; }
  return f;
}
#define RES(T, n) T n##_ = (T)sym(#n)

static PInterlockedExchangeAdd IXA;
static PGetCurrentThreadId GCTI;
static volatile LONG g_sum;
static volatile LONG g_tids[WORKERS];
static DWORD WINAPI worker(LPVOID arg) {
  unsigned idx = (unsigned)(UINT_PTR)arg; unsigned s = 0;
  for (unsigned i = idx * PER; i < (idx + 1) * PER; i++) s += i % 7;
  IXA(&g_sum, (LONG)s);
  g_tids[idx] = GCTI ? (LONG)GCTI() : 0;
  return 100 + idx;
}

static void probe(void) {
  K = GetModuleHandleA("kernel32.dll");
  STUB = K ? GetProcAddress(K, "IsySb4NoSuchExport_q7") : 0;
  put("{\"probe\":\"apiprobe/v0\",\"os\":\"win32\",\"bits\":"); putu(sizeof(void *) * 8);
  put(",\"checks\":{");
  check_begin("getprocaddress_unknown_is_null", STUB == 0); check_end();
  /* version */
  { RES(PGetVersionExA, GetVersionExA); RES(PGetVersion, GetVersion);
    OSVERSIONINFOA vi; vi.dwOSVersionInfoSize = sizeof vi;
    int ok = GetVersionExA_ && GetVersionExA_(&vi);
    check_begin("version", ok);
    if (ok) { kv_u("major", vi.dwMajorVersion); kv_u("minor", vi.dwMinorVersion); kv_u("build", vi.dwBuildNumber); kv_u("platform", vi.dwPlatformId); }
    else kv_s("why", GetVersionExA_ ? "call_failed" : "missing:GetVersionExA");
    if (GetVersion_) kv_u("getversion_raw", GetVersion_());
    check_end(); }
  /* system info */
  { RES(PGetSystemInfo, GetSystemInfo); RES(PGlobalMemoryStatusEx, GlobalMemoryStatusEx);
    check_begin("sysinfo", GetSystemInfo_ != 0);
    if (GetSystemInfo_) { SYSTEM_INFO si; GetSystemInfo_(&si); kv_u("page_size", si.dwPageSize); kv_u("cpus", si.dwNumberOfProcessors); }
    else kv_s("why", "missing:GetSystemInfo");
    if (GlobalMemoryStatusEx_) { MEMORYSTATUSEX m; m.dwLength = sizeof m; if (GlobalMemoryStatusEx_(&m)) kv_u("total_phys_mib", (unsigned)(m.ullTotalPhys >> 20)); }
    else kv_s("note", "missing:GlobalMemoryStatusEx");
    check_end(); }
  /* memory */
  { RES(PVirtualAlloc, VirtualAlloc); RES(PVirtualFree, VirtualFree); RES(PGetProcessHeap, GetProcessHeap); RES(PHeapAlloc, HeapAlloc); RES(PHeapFree, HeapFree);
    int ok = 0; unsigned sum = 0;
    if (VirtualAlloc_ && VirtualFree_) {
      unsigned char *p = (unsigned char *)VirtualAlloc_(0, MEMSZ, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
      if (p) { for (unsigned i = 0; i < MEMSZ; i += 4096) p[i] = (unsigned char)(i >> 12); for (unsigned i = 0; i < MEMSZ; i += 4096) sum += p[i];
               ok = VirtualFree_(p, 0, MEM_RELEASE) && sum == 522240u /* 16 x sum(0..255) */; }
    }
    int hok = 0;
    if (GetProcessHeap_ && HeapAlloc_ && HeapFree_) { HANDLE h = GetProcessHeap_(); unsigned char *q = (unsigned char *)HeapAlloc_(h, HEAP_ZERO_MEMORY, 65536);
      if (q) { hok = q[0] == 0 && q[65535] == 0; q[1] = 7; hok = hok && HeapFree_(h, 0, q); } }
    check_begin("memory", ok && hok); kv_u("virtual_bytes", MEMSZ); kv_u("page_touch_sum", sum); kv_u("heap_ok", hok);
    if (!VirtualAlloc_) kv_s("why", "missing:VirtualAlloc");
    check_end(); }
  /* temp file */
  { RES(PGetTempPathA, GetTempPathA); RES(PCreateFileA, CreateFileA); RES(PWriteFile, WriteFile); RES(PReadFile, ReadFile);
    RES(PCloseHandle, CloseHandle); RES(PDeleteFileA, DeleteFileA); RES(PGetFileSize, GetFileSize); RES(PGetLastError, GetLastError);
    char dir[260]; char path[300]; const char *why = 0; int ok = 0; DWORD n = 0, size = 0, gone_err = 0; int via_fallback = 0;
    DWORD dl = GetTempPathA_ ? GetTempPathA_(sizeof dir, dir) : 0;
    if (!dl || dl >= sizeof dir) { via_fallback = 1; dir[0] = '.'; dir[1] = '\\'; dir[2] = 0; dl = 2; }
    unsigned i = 0; for (; i < dl; i++) path[i] = dir[i];
    const char *fn = "isy_sb4_probe.tmp"; for (unsigned j = 0; fn[j]; j++) path[i++] = fn[j]; path[i] = 0;
    if (!CreateFileA_ || !WriteFile_ || !ReadFile_ || !CloseHandle_ || !DeleteFileA_) why = "missing:file_api";
    else {
      HANDLE h = CreateFileA_(path, GENERIC_WRITE, 0, 0, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, 0);
      if (h == INVALID_HANDLE_VALUE) why = "create_failed";
      else {
        WriteFile_(h, PAYLOAD, sizeof PAYLOAD - 1, &n, 0); CloseHandle_(h);
        h = CreateFileA_(path, GENERIC_READ, 0, 0, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, 0);
        char back[64] = { 0 }; DWORD r = 0;
        if (h != INVALID_HANDLE_VALUE) { if (GetFileSize_) size = GetFileSize_(h, 0); ReadFile_(h, back, sizeof back, &r, 0); CloseHandle_(h); }
        int same = r == sizeof PAYLOAD - 1; for (DWORD k = 0; same && k < r; k++) same = back[k] == PAYLOAD[k];
        int del = DeleteFileA_(path);
        HANDLE h2 = CreateFileA_(path, GENERIC_READ, 0, 0, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, 0);
        if (h2 == INVALID_HANDLE_VALUE) { if (GetLastError_) gone_err = GetLastError_(); } else CloseHandle_(h2);
        ok = n == sizeof PAYLOAD - 1 && same && del && h2 == INVALID_HANDLE_VALUE;
        if (!ok) why = "roundtrip_mismatch";
      }
    }
    check_begin("tempfile", ok); kv_s("temp_dir", via_fallback ? "(fallback .\\)" : dir); kv_u("written", n); kv_u("size", size); kv_u("gone_last_error", gone_err);
    if (via_fallback) kv_s("note", GetTempPathA_ ? "GetTempPathA_failed" : "missing:GetTempPathA");
    if (why) kv_s("why", why);
    check_end(); }
  /* threads */
  { RES(PCreateThread, CreateThread); RES(PWaitForSingleObject, WaitForSingleObject); RES(PGetExitCodeThread, GetExitCodeThread); RES(PCloseHandle, CloseHandle);
    IXA = (PInterlockedExchangeAdd)sym("InterlockedExchangeAdd"); GCTI = (PGetCurrentThreadId)sym("GetCurrentThreadId");
    int ok = 0; unsigned codes_ok = 0, distinct = 0; const char *why = 0;
    if (!CreateThread_ || !WaitForSingleObject_ || !IXA) why = "missing:thread_api";
    else {
      HANDLE th[WORKERS]; g_sum = 0;
      for (unsigned i = 0; i < WORKERS; i++) th[i] = CreateThread_(0, 0, worker, (LPVOID)(UINT_PTR)i, 0, 0);
      for (unsigned i = 0; i < WORKERS; i++) if (th[i]) {
        WaitForSingleObject_(th[i], 10000); DWORD c = 0;
        if (GetExitCodeThread_ && GetExitCodeThread_(th[i], &c) && c == 100 + i) codes_ok++;
        if (CloseHandle_) CloseHandle_(th[i]); }
      for (unsigned i = 0; i < WORKERS; i++) { int d = g_tids[i] != 0; for (unsigned j = 0; j < i; j++) if (g_tids[j] == g_tids[i]) d = 0; distinct += d; }
      unsigned want = 0; for (unsigned i = 0; i < WORKERS * PER; i++) want += i % 7;
      ok = (unsigned)g_sum == want && codes_ok == WORKERS;
      if (!ok) why = "result_mismatch";
    }
    check_begin("threads", ok); kv_u("workers", WORKERS); kv_u("exit_codes_ok", codes_ok); kv_u("distinct_tids", distinct); kv_u("sum", (unsigned long)g_sum);
    if (why) kv_s("why", why);
    check_end(); }
  put("},\"missing_exports\":"); putu(g_missing); put("}\n");
}

void __stdcall entry(void) {
  probe();
  HANDLE o = GetStdHandle(STD_OUTPUT_HANDLE); DWORD w = 0;
  BOOL ok = WriteFile(o, OBUF, OBUFN, &w, 0);
  ExitProcess(ok && w == OBUFN ? 0 : 3);
}
#else
/* ---------------- Linux baseline ---------------- */
static volatile int32_t g_sum;
static pid_t g_tids[WORKERS];
static void *worker(void *arg) {
  unsigned idx = (unsigned)(uintptr_t)arg; unsigned s = 0;
  for (unsigned i = idx * PER; i < (idx + 1) * PER; i++) s += i % 7;
  __atomic_fetch_add(&g_sum, (int32_t)s, __ATOMIC_SEQ_CST);
  g_tids[idx] = gettid();
  return (void *)(uintptr_t)(100 + idx);
}
static void probe(void) {
  put("{\"probe\":\"apiprobe/v0\",\"os\":\"linux\",\"bits\":"); putu(sizeof(void *) * 8);
  put(",\"checks\":{");
  { struct utsname u; int ok = uname(&u) == 0; check_begin("version", ok); if (ok) { kv_s("sysname", u.sysname); kv_s("release", u.release); } check_end(); }
  { long ps = sysconf(_SC_PAGESIZE), n = sysconf(_SC_NPROCESSORS_ONLN), ph = sysconf(_SC_PHYS_PAGES);
    check_begin("sysinfo", ps > 0 && n > 0); kv_u("page_size", ps); kv_u("cpus", n); kv_u("total_phys_mib", (unsigned)((unsigned long long)ph * ps >> 20)); check_end(); }
  { unsigned sum = 0; int ok = 0;
    unsigned char *p = mmap(0, MEMSZ, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    if (p != MAP_FAILED) { for (unsigned i = 0; i < MEMSZ; i += 4096) p[i] = (unsigned char)(i >> 12); for (unsigned i = 0; i < MEMSZ; i += 4096) sum += p[i]; ok = munmap(p, MEMSZ) == 0 && sum == 522240u /* 16 x sum(0..255) */; }
    unsigned char *q = calloc(1, 65536); int hok = q && q[0] == 0 && q[65535] == 0; free(q);
    check_begin("memory", ok && hok); kv_u("virtual_bytes", MEMSZ); kv_u("page_touch_sum", sum); kv_u("heap_ok", hok); check_end(); }
  { const char *dir = getenv("TMPDIR"); if (!dir || !*dir) dir = "/tmp";
    char path[300]; unsigned i = 0; for (; dir[i] && i < 250; i++) path[i] = dir[i]; const char *fn = "/isy_sb4_probe.tmp"; for (unsigned j = 0; fn[j]; j++) path[i++] = fn[j]; path[i] = 0;
    int ok = 0; long n = 0, r = 0; unsigned size = 0, gone = 0; char back[64] = { 0 };
    int fd = open(path, O_CREAT | O_TRUNC | O_WRONLY, 0600);
    if (fd >= 0) { n = write(fd, PAYLOAD, sizeof PAYLOAD - 1); close(fd);
      fd = open(path, O_RDONLY); if (fd >= 0) { size = (unsigned)lseek(fd, 0, SEEK_END); lseek(fd, 0, SEEK_SET); r = read(fd, back, sizeof back); close(fd); }
      int same = r == (long)sizeof PAYLOAD - 1 && memcmp(back, PAYLOAD, (size_t)r) == 0;
      int del = unlink(path) == 0; int fd2 = open(path, O_RDONLY); if (fd2 < 0) gone = (unsigned)errno; else close(fd2);
      ok = n == (long)sizeof PAYLOAD - 1 && same && del && fd2 < 0; }
    check_begin("tempfile", ok); kv_s("temp_dir", dir); kv_u("written", (unsigned)n); kv_u("size", size); kv_u("gone_errno", gone); check_end(); }
  { pthread_t th[WORKERS]; unsigned codes_ok = 0, distinct = 0; g_sum = 0;
    for (unsigned i = 0; i < WORKERS; i++) pthread_create(&th[i], 0, worker, (void *)(uintptr_t)i);
    for (unsigned i = 0; i < WORKERS; i++) { void *c = 0; pthread_join(th[i], &c); if ((uintptr_t)c == 100 + i) codes_ok++; }
    for (unsigned i = 0; i < WORKERS; i++) { int d = g_tids[i] != 0; for (unsigned j = 0; j < i; j++) if (g_tids[j] == g_tids[i]) d = 0; distinct += d; }
    unsigned want = 0; for (unsigned i = 0; i < WORKERS * PER; i++) want += i % 7;
    int ok = (uint32_t)g_sum == (uint32_t)want && codes_ok == WORKERS;
    check_begin("threads", ok); kv_u("workers", WORKERS); kv_u("exit_codes_ok", codes_ok); kv_u("distinct_tids", distinct); kv_u("sum", (uint32_t)g_sum); check_end(); }
  put("}}\n");
}
int main(void) { probe(); return write(1, OBUF, OBUFN) == (long)OBUFN ? 0 : 3; }
#endif
