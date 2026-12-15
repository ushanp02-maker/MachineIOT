#include "Simulator.h"
#include <cassert>
#include <string>

struct Board {
  int first = 0, second = 0, heat = 0;
  uint32_t generation = 0;
  std::string reply;
  void outputs(int m1, int m2, int h) { first = m1; second = m2; heat = h; }
  void line(const char *text) { reply = text; }
  void setting(const char *name, int value) { reply = std::string(name) + ":" + std::to_string(value); }
  void status(int, int, int, bool, uint32_t gen, bool) { generation = gen; }
};

void send(simulator::Controller<Board> &controller, const std::string &line, uint32_t time) {
  for (char ch : line + "\n") controller.receive(ch, time, true);
}

int main() {
  Board board;
  simulator::Controller<Board> controller(board);
  controller.begin(0);
  assert(board.first == 0 && board.second == 0 && board.heat == 0);
  assert(simulator::duty(0) == 0 && simulator::duty(100) == 255);
  send(controller, "M1:100", 1);
  assert(board.reply == "ERROR:DISARMED");
  send(controller, "STOP", 2);
  send(controller, "STATUS", 2);
  assert(board.generation == 1);
  send(controller, "ARM:1\r", 2);
  assert(board.reply == "OK:ARM");
  send(controller, "M1:100", 3);
  send(controller, "M2:25", 3);
  for (uint32_t now = 25; now <= 1250; now += 25) controller.tick(now, true);
  assert(board.first == 255 && board.second == simulator::duty(25));
  for (const auto &invalid : {"M1:101", "M1:4x", "M1:-1", "M1:", "M1:+1", "M1:99999999999999999999999999"}) {
    send(controller, invalid, 1252);
    assert(board.reply.find("ERROR:") == 0 && board.first == 255);
  }
  send(controller, "HEAT:100", 1253);
  assert(board.reply == "HEAT:25" && board.heat == simulator::duty(25));
  for (uint32_t now = 2000; now < 16253; now += 1000) {
    send(controller, "PING", now);
    controller.tick(now, true);
  }
  controller.tick(16253, true);
  assert(board.heat == 0 && board.reply == "EVENT:HEAT_TIMEOUT");
  send(controller, "HEAT:20", 16254);
  assert(board.heat == 0);
  send(controller, "STOP", 16255);
  send(controller, "ARM:1", 16256);
  assert(board.reply == "ERROR:ARM_REJECTED");
  send(controller, "M1:40", 16257);
  assert(board.first == 0 && board.second == 0);
  send(controller, "ARM:2", 16258);
  send(controller, "M1:40", 16259);
  controller.tick(16284, true);
  assert(board.first > 0);
  controller.tick(19259, true);
  assert(board.first == 0 && board.heat == 0 && board.reply == "EVENT:WATCHDOG");
  send(controller, "ARM:3", 19260);
  controller.tick(19261, false);
  assert(board.reply == "EVENT:THERMAL");
}
