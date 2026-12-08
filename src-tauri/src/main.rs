// 在 Windows 发布版中不显示控制台窗口
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    shiye_reader_lib::run()
}
