#include <jni.h>
#include <cstring>
#include <cstdlib>
#include <vector>
#include "node.h"

extern "C" JNIEXPORT jint JNICALL
Java_com_dukkan_server_NodeService_startNode(JNIEnv *env, jclass, jobjectArray args) {
    const jsize argc = env->GetArrayLength(args);
    // libuv requires all argument strings to sit in one contiguous block.
    size_t total = 0;
    std::vector<const char *> strings(argc);
    for (jsize i = 0; i < argc; i++) {
        strings[i] = env->GetStringUTFChars(static_cast<jstring>(env->GetObjectArrayElement(args, i)), nullptr);
        total += strlen(strings[i]) + 1;
    }
    char *buffer = static_cast<char *>(calloc(total, 1));
    std::vector<char *> argv(argc);
    char *cursor = buffer;
    for (jsize i = 0; i < argc; i++) {
        strcpy(cursor, strings[i]);
        argv[i] = cursor;
        cursor += strlen(cursor) + 1;
    }
    return node::Start(argc, argv.data());
}
