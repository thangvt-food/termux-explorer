# Termux Explorer

Web duyệt & xem file chạy trong Termux / PRoot Debian trên Android. Không dùng
bất kỳ package ngoài nào — chỉ Node.js thuần.

## Tính năng

- Duyệt thư mục: breadcrumb, sidebar thư mục nhanh, lọc tên, hiện/ẩn file `.*`,
  sắp xếp theo tên / thời gian / kích thước / đuôi.
- Xem trước: text & code (tô màu cú pháp, số dòng), Markdown render, ảnh, audio,
  video (tua được nhờ HTTP Range), PDF, HTML trong iframe sandbox, hex-dump cho
  file nhị phân, thống kê thư mục (số file + tổng dung lượng).
- Thao tác: sửa & lưu file, tạo file/thư mục, đổi tên, xoá, tải xuống, tải lên
  (nút hoặc kéo-thả, có progress và tuỳ chọn ghi đè), tìm tên file đệ quy,
  mở file bằng app Android khác qua `termux-open`.
- Giao diện tối ưu cho điện thoại: hàng chạm cao 58px, menu tác vụ dạng
  bottom-sheet, thanh nút dưới tầm ngón cái, vuốt trái/phải để sang file trước/sau,
  chế độ lưới có thumbnail, PWA manifest (thêm được ra màn hình chính).

## Yêu cầu

- Android + [Termux](https://termux.dev), và Node.js:

```sh
pkg install nodejs        # nếu chạy trực tiếp trong Termux
# hoặc trong Debian/PRoot: apt install nodejs
```

- Tuỳ chọn: `pkg install termux-api` (app Termux:API) để dùng nút "Mở bằng app khác".

## Cài đặt

```sh
git clone <repo-cua-ban> termux-explorer
cd termux-explorer
./explorer.sh start
```

Mở `http://127.0.0.1:8787` bằng trình duyệt trên chính điện thoại.

## Sử dụng

```sh
./explorer.sh start          # chạy nền (nohup), ghi log vào explorer.log
./explorer.sh status         # trạng thái + phiên bản
./explorer.sh url            # in link và mở trình duyệt (cần termux-open-url)
./explorer.sh restart        # nạp lại sau khi sửa code
./explorer.sh stop
./explorer.sh log
./explorer.sh autostart      # tự bật mỗi lần vào shell Debian (~/.bashrc)
./explorer.sh no-autostart   # gỡ autostart
```

### Biến môi trường

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `PORT` | `8787` | cổng lắng nghe |
| `LAN` | off | `1` → bind `0.0.0.0` và bật token |
| `HOST` | `127.0.0.1` | ghi đè địa chỉ bind |
| `TOKEN` | tự sinh | token khi mở LAN (lưu ở `.token`) |
| `ROOTS` | tự dò | danh sách thư mục được phép xem, phân tách bằng `:` |
| `START_DIR` | root đầu tiên | thư mục mở khi vào trang |
| `MAX_TEXT` | `2097152` | giới hạn kích thước xem trước/sửa file text |

Ví dụ: `PORT=9000 ROOTS=/sdcard:/root ./explorer.sh restart`

Mặc định server chỉ lắng nghe `127.0.0.1`, tức chỉ truy cập được từ chính điện
thoại. Bật `LAN=1` sẽ bind `0.0.0.0` và **bắt buộc token** — khi đó server có thể
bị bất kỳ thiết bị nào trong cùng mạng đọc/ghi file trong phạm vi `ROOTS`, chỉ nên
bật khi bạn hiểu rõ rủi ro.

## Cấu trúc

```
server.js              HTTP server + API (không dependency)
public/index.html      khung giao diện
public/style.css       style desktop + mobile
public/app.js          logic phía trình duyệt
explorer.sh           start/stop/autostart/url
```

API: `/api/config` `/api/ls` `/api/read` `/api/info` `/api/find` `/api/upload`
`/api/mkdir` `/api/write` `/api/rename` `/api/delete` `/api/open` và `/raw`
(stream file, hỗ trợ Range).

Mọi đường dẫn đều bị giới hạn trong `ROOTS`; symlink trỏ ra ngoài bị chặn (403).

## Gỡ

```sh
./explorer.sh no-autostart && ./explorer.sh stop
```
