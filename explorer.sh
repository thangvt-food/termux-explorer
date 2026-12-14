#!/bin/sh
# explorer.sh start|stop|restart|status|log|autostart|no-autostart
DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
PORT="${PORT:-8787}"
PIDFILE="$DIR/explorer.pid"
LOG="$DIR/explorer.log"
MARK="# >>> termux-explorer autostart >>>"
NODE="${NODE:-$(command -v node 2>/dev/null || echo /data/data/com.termux/files/usr/bin/node)}"
RC="$HOME/.bashrc"

log_trim() { [ -f "$LOG" ] && [ "$(wc -c < "$LOG")" -gt 524288 ] && tail -n 200 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"; }

is_up() { [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; }

start() {
  if is_up; then echo "đã chạy: pid $(cat "$PIDFILE") — http://127.0.0.1:$PORT"; return; fi
  if [ ! -x "$NODE" ]; then echo "không tìm thấy node ($NODE). Chạy: apt install nodejs  hoặc  pkg install nodejs" >&2; return 1; fi
  if [ -z "$HOST" ] && [ "$LAN" = "1" ]; then HOST=0.0.0.0; fi
  log_trim
  PORT="$PORT" HOST="${HOST:-127.0.0.1}" LAN="$LAN" TOKEN="$TOKEN" nohup "$NODE" "$DIR/server.js" >>"$LOG" 2>&1 &
  echo $! >"$PIDFILE"
  sleep 1
  if is_up; then echo "pid $(cat "$PIDFILE")"; tail -n 5 "$LOG"; else echo "không bật được:"; tail -n 20 "$LOG"; return 1; fi
}

stop() {
  if is_up; then kill "$(cat "$PIDFILE")" && rm -f "$PIDFILE" && echo "đã dừng"; else echo "chưa chạy"; fi
}

autostart() {
  [ -f "$RC" ] || : >"$RC"
  if grep -qF "$MARK" "$RC"; then echo "đã gắn sẵn trong $RC"; return; fi
  cat >>"$RC" <<'RC'
# >>> termux-explorer autostart >>>
# Tự bật web duyệt file mỗi lần vào Debian/Termux shell (xoá bằng: ./explorer.sh no-autostart)
case "$-" in
  *i*) [ -x /root/termux-explorer/explorer.sh ] && /root/termux-explorer/explorer.sh start >/dev/null 2>&1 ;;
esac
# <<< termux-explorer autostart <<<
RC
  echo "đã gắn autostart vào $RC — lần login sau sẽ tự chạy http://127.0.0.1:${PORT}"
}

noautostart() {
  if grep -qF "$MARK" "$RC"; then
    awk -v m="$MARK" -v e="# <<< termux-explorer autostart <<<" 'index($0,m){skip=1} index($0,e){skip=0;next} !skip' "$RC" > "$RC.tmp" && mv "$RC.tmp" "$RC"
    echo "đã gỡ khỏi $RC"
  else echo "chưa gắn"; fi
}

url() {
  u="http://127.0.0.1:$PORT"
  t=$(tail -n 40 "$LOG" 2>/dev/null | grep -oE 'token: [0-9a-f]{6,}' | tail -1 | cut -d' ' -f2)
  [ -n "$t" ] && u="$u/?token=$t"
  echo "$u"
  if command -v termux-open-url >/dev/null 2>&1; then termux-open-url "$u" && echo "(đã mở trình duyệt)"; fi
}

case "$1" in
  start) start ;;
  stop) stop ;;
  restart) stop; sleep 0.4; start ;;
  url) url ;;
  status)
    if is_up; then echo "đang chạy, pid $(cat "$PIDFILE")"; curl -s -o /dev/null -w "HTTP %{http_code}\n" "http://127.0.0.1:$PORT/api/config"; else echo "không chạy"; fi
    grep -qF "$MARK" "$RC" 2>/dev/null && echo "autostart: ĐÃ gắn vào $RC" || echo "autostart: chưa gắn"
    "$NODE" -e 'console.log("node:", process.version)' 2>/dev/null || echo "node: $NODE" ;;
  log) tail -n 40 "$LOG" ;;
  autostart) autostart ;;
  no-autostart) noautostart ;;
  *) echo "dùng: $0 {start|stop|restart|url|status|log|autostart|no-autostart}
  PORT=8787        cổng (mặc định 8787)
  LAN=1            bind 0.0.0.0 + token để mở từ thiết bị khác
  ROOTS=/sdcard:/root   giới hạn thư mục được phép xem
  TOKEN=abc123     tự đặt token khi LAN=1";
     is_up && echo "(đang chạy: pid $(cat "$PIDFILE"))" ;;
esac
