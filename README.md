# Prototype dựng video bản đồ bằng code (Remotion)

Repository này chứa prototype minh họa cho đề xuất thêm nhánh dựng video bằng code (`Remotion`) trong sandbox cho cảnh bản đồ, số liệu và chữ động. Toàn bộ cảnh quay flycam 2.5D bản đồ Việt Nam (12 giây, `1280×720`, `30fps`, `360` khung hình) được dựng từ một codebase `Remotion` duy nhất và tệp cấu hình JSON, không gọi model tạo video.

## Thành phần chính

- `src/specs/spec-v1-vi.json` và `src/specs/spec-v2-en.json`: hai cấu hình JSON dùng chung một template (bản tiếng Việt màu đỏ VinSmart Future và bản tiếng Anh màu cyan).
- `src/remotion/VnDataNetworkScene.tsx`: cảnh bản đồ 2.5D nghiêng, mạng lưới dữ liệu cắt gọn trong ranh giới đất liền Việt Nam, đủ quần đảo Hoàng Sa và Trường Sa, nhãn địa danh chiếu lên lớp `2D` phẳng để chữ sắc nét khi camera di chuyển.
- `public/data/basemap-dark.jpg` và `public/data/vn-official-hs-ts.json`: ảnh vệ tinh NASA Blue Marble (Public Domain) đã cắt vùng Việt Nam và Biển Đông, cùng GeoJSON ranh giới 63 tỉnh thành và hai quần đảo Hoàng Sa, Trường Sa từ kho `nguyenduy1133/Free-GIS-Data`.
- `src/App.tsx`: trang web tĩnh bọc `@remotion/player` để xem trực tiếp, sửa nhanh màu/tiêu đề/điểm ghim/JSON, kéo thanh so sánh với Hình 1 và Hình 2, và phát lại 2 tệp MP4 đã render sẵn.

## Chạy thử ở máy cá nhân

```bash
npm install
npm run dev
```

Tạo lại gói dữ liệu bản đồ offline (khi cần tải lại ảnh vệ tinh NASA Blue Marble và xử lý GeoJSON):

```bash
npm run prepare:assets
```

Render cả hai tệp MP4 (`out/vn-network-v1-vi.mp4`, `out/vn-network-v2-en.mp4`), trích xuất ảnh khung hình đối chiếu và đo thời gian render thật vào `public/data/benchmark.json`:

```bash
npm run render:all
```

Build bản web tĩnh để đưa lên GitHub Pages hoặc Vercel:

```bash
npm run build
```

## Đưa lên web tĩnh

- **GitHub Pages:** dự án đã có sẵn tệp `.github/workflows/deploy-pages.yml` và cấu hình `base: './'` trong `vite.config.ts`. Đẩy thư mục này thành repository trên GitHub rồi bật Pages với nguồn `GitHub Actions`.
- **Vercel:** đã có sẵn tệp `vercel.json` (`buildCommand: npm run build`, `outputDirectory: dist`). Kết nối repository trên Vercel là tự động xuất bản.

## Ghi chú kiến trúc bản đồ

Prototype này dùng ảnh vệ tinh cắt cục bộ theo hệ tọa độ `EPSG:3857` kèm tệp GeoJSON đơn giản hóa để giữ trang web demo tải nhanh và nhẹ. Khi mở rộng lên bản đồ đa mức zoom cho nhiều quốc gia, hướng phù hợp hơn là chuyển lớp ảnh nền sang tệp `.pmtiles` đóng gói cục bộ trong sandbox.
