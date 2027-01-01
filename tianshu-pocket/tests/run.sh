#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
if [[ -d "/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin" ]]; then
    export PATH="/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin:$PATH"
fi
mkdir -p qa
out=$(mktemp -d qa/test.XXXXXXXX)
javac -encoding UTF-8 -cp lib/zxing-core-3.5.3.jar -d "$out" \
  android/src/cn/tianshu/pocket/Machine.java tests/MachineTest.java
java -Djava.awt.headless=true -cp "$out:lib/zxing-core-3.5.3.jar" cn.tianshu.pocket.MachineTest
