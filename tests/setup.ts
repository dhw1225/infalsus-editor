Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
  configurable: true,
  value: () => ({
    drawImage() {},
    fillRect() {},
    getImageData: () => null,
    fillStyle: "",
    globalCompositeOperation: "source-over",
  }),
});

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;
