import { describe, expect, it } from "vitest";
import { SerialTaskQueue } from "../src/persistence/serialTaskQueue";

describe("SerialTaskQueue", () => {
  it("runs writes FIFO even when later work would resolve faster", async () => {
    const queue = new SerialTaskQueue();
    const order: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const first = queue.run(async () => {
      order.push("first:start");
      await firstGate;
      order.push("first:end");
      return 1;
    });
    const second = queue.run(async () => {
      order.push("second");
      return 2;
    });

    await Promise.resolve();
    expect(order).toEqual(["first:start"]);
    releaseFirst();
    await expect(Promise.all([first, second])).resolves.toEqual([1, 2]);
    expect(order).toEqual(["first:start", "first:end", "second"]);
  });

  it("continues with the next write after a failure", async () => {
    const queue = new SerialTaskQueue();
    const failed = queue.run(async () => { throw new Error("disk full"); });
    const recovered = queue.run(async () => "saved");

    await expect(failed).rejects.toThrow("disk full");
    await expect(recovered).resolves.toBe("saved");
  });
});
