# Điểm lắp đặt và vòng đời bộ máy

- Trong **Nhà phân phối**, chọn loại điểm **NPP**, **C2** hoặc **Đại lý** khi tạo hoặc chỉnh sửa. C2 có đúng một NPP chủ quản và không cần nhập tên đại lý. Đại lý chỉ được phân loại để tra cứu, lọc hồ sơ. Dùng bộ lọc **Ghép bộ → Đã thu hồi** để xem điểm từng có máy và hiện đã trả hết.
- Vào **Cấp phát / thu hồi → Vòng đời bộ máy** để xác nhận quyền sở hữu, tình trạng, giờ ngừng hoặc chạy lại và lịch hẹn theo giờ Việt Nam. Lịch sử thay đổi được ghi vào nhật ký tác nghiệp. Mỗi bộ theo dõi một đợt ngừng và một lịch hẹn hiện tại.
- Kỹ thuật viên có thể thu hồi từng bộ máy công ty cấp đang lắp ở cả ba miền. Phiếu tự điền tài khoản kỹ thuật viên hoặc quản trị viên đang đăng nhập. Với hồ sơ chưa xác định sở hữu, đối chiếu và xác nhận máy thuộc công ty ngay trên phiếu. Mục **Thu hồi về kho nào?** mặc định theo miền của bộ máy. Quản trị viên có thể chọn cả ba kho. Trong **Kho ba miền**, lọc theo kho nhận để xác nhận tiếp nhận, bảo dưỡng và ghi kết quả. Hồ sơ kho cũ thiếu miền hiện ở bộ lọc **Chưa rõ kho** để đối soát.
- Một NPP hoặc C2 có thể lắp nhiều bộ máy. Đại lý bán lẻ vẫn không được gắn bộ máy.
- Trong **Bộ máy & kho thiết bị → Chỉnh sửa**, chọn **Đã bán**, xác nhận NPP/C2 đã mua rồi lưu. Bộ đã bán rời khỏi kho và danh sách công ty, giữ seri, liên kết và ngày lịch sử, và xuất hiện trong **Máy đã bán · Bảo dưỡng**.
- Mở **Chi tiết** trên thẻ kho để xem mã quản lý kèm seri (hoặc Chưa có seri). Máy tính hiện mã quản lý cùng loại máy.
- Dùng lịch bảo trì định kỳ hiện có cho cả hai hình thức sở hữu. Tái lắp bộ vừa thu hồi giữ lịch bảo trì đã ghi nhận.
- **Tổng quan** đếm bộ đang lắp theo điểm thực tế. Bộ ngừng hoặc đang sửa ngoài điểm không tính là đang hoạt động. Bộ cũ chưa xác nhận tình trạng nằm trong mục riêng trên thẻ tổng quan. **Bộ máy & kho thiết bị** hiển thị vị trí hiện tại và tình trạng của bộ đã đưa về kho.

Trước khi phát hành, chạy [đối soát chỉ đọc](../scripts/audit-installation-points.sql) với quyền xem đủ dữ liệu. Đối chiếu các điểm trùng, miền, bộ lịch sử và quyền sở hữu còn thiếu. Giữ trạng thái chưa xác nhận khi hồ sơ chưa đủ căn cứ. Áp dụng các migration ngày 09/12 theo thứ tự tên trên staging trước khi kiểm thử bằng tài khoản đúng quyền. Bản local sử dụng dữ liệu mẫu và không cần cấu hình Supabase.


## Hồ sơ vòng đời và nguồn gốc thiết bị

- Tổng quan có bốn số liệu liên kết danh sách bộ máy đang lắp; chọn mã bộ để mở trực tiếp hồ sơ vòng đời. Các bộ trong kho không cộng vào các số liệu này.
- Tab **Vòng đời bộ máy** liên kết nhật ký theo `set_code` ổn định và sự kiện thay thiết bị; giữ mã bản ghi, thời gian và người thực hiện nếu có. Vị trí hiện tại trình bày riêng với lịch sử.
- Tab **Nguồn gốc thiết bị** truy xuất sự kiện lắp/tháo qua `category` + ID thiết bị. Sự kiện lưu điểm và bộ tại thời điểm thay; không suy diễn khoảng lưu trú hoặc điểm lắp trước từ vị trí hiện tại, mã hiển thị hay seri trùng.
- Không tự gán lịch sử của bộ cho tất cả thiết bị đang gắn. Các lần ghép cũ chỉ có mô tả văn bản không đủ để khẳng định nguồn gốc từng thiết bị; hiển thị thiếu lịch sử. Liên kết thiết bị mâu thuẫn phải đối soát trước.
- Chỉ đọc nguồn hiện có, theo quyền của phiên đăng nhập; không bổ sung hoặc chỉnh dữ liệu lịch sử. Khi tải nhật ký lỗi, hiển thị cảnh báo dữ liệu có thể chưa đầy đủ.
- Bản xem trước: `node output/provenance-preview.mjs`, cổng 5198, dữ liệu mẫu và tắt Supabase. Bộ kiểm thử nguồn gốc: `node --test tests/machineProvenance.test.mjs`.


## Tổng quan và Sức khỏe bộ máy

- Giữ biểu đồ phân bố miền và hệ máy; Sức khỏe nằm ngay sau biểu đồ. Bộ máy cấp phát và lịch sử sửa chữa mặc định thu gọn, mở khi chọn số liệu liên quan.
- Sức khỏe dùng nguồn phiếu, bộ máy và thiết bị hiện có. Biểu đồ tình trạng dùng trạng thái vận hành được ghi nhận; không suy ra đang hoạt động chỉ vì đã lắp. Máy thiếu trạng thái nằm ở nhóm chưa xác nhận.
- Tỷ lệ thiết bị có lỗi vẫn là đối chiếu phiếu trong kỳ với thiết bị thuộc bộ đã lắp có liên kết hợp lệ, không phải phần trăm thời gian hoạt động. Thiếu liên kết và thiếu ngày được báo riêng.
- Biểu đồ model và xu hướng mở danh sách phiếu; phân tích bổ sung và thiết bị ổn định nằm trong mục mở rộng. Kho miền/thu hồi được tách riêng, chỉ hiển thị bộ trong phạm vi miền đã cấp cho màn hình.
- C2 hiển thị loại điểm và tên NPP chủ quản bằng ID, không suy đoán theo tên. Mở hồ sơ giữ liên kết vòng đời hiện có.
- Bản local 5198 chạy mã app chính với dữ liệu mẫu, ngắt kết nối Supabase. Kiểm tra trên mobile và web trước khi duyệt production.

- Bố cục Tổng quan theo bản duyệt 555.PNG: bộ lọc ngày lắp/miền/loại điểm/NPP nằm cùng hàng; bốn thẻ trạng thái đứng ngay trước hai biểu đồ. Bộ chọn miền dùng chung trạng thái miền của app, không tạo nguồn dữ liệu hoặc quyền mới.
- Phần thống kê phụ, sở hữu máy, nút lắp đặt và xuất báo cáo nằm trong mục mở rộng cuối trang. Sức khỏe dùng bộ chọn năm và loại thiết bị; lọc ngày/điểm lắp và chi tiết cách tính được thu gọn. Màu sắc dùng biến giao diện app chính.

- Release gate: run the protected Production additive safety migration workflow with installation-lifecycle before deploying the app. The staging job verifies the lifecycle with synthetic data rolled back to a savepoint. The production transaction verifies that all pre-existing row values are preserved. The original lifecycle migration uses the historical one-set index. For releases that allow multiple machines and sale recording, use the protected multiple-machines-and-sale mode on the existing lifecycle schema.
