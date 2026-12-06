import type { Page } from "@playwright/test";
import { EntrancePage } from "./entrance-page";
import { HomePage } from "./home-page";
import { HostSheet } from "./host-sheet";
import { NewRoomPage } from "./new-room-page";
import { RoomPage } from "./room-page";

/** 1台の端末（1つのブラウザのページ）と、その端末で開く画面。 */
export class Phone {
  readonly page: Page;
  readonly home: HomePage;
  readonly newRoom: NewRoomPage;
  readonly entrance: EntrancePage;
  readonly room: RoomPage;
  readonly host: HostSheet;

  constructor(page: Page) {
    this.page = page;
    this.home = new HomePage(page);
    this.newRoom = new NewRoomPage(page);
    this.entrance = new EntrancePage(page);
    this.room = new RoomPage(page);
    this.host = new HostSheet(page);
  }
}
