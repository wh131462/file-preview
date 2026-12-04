export const IMAGE_MIN_ZOOM = 0.01;
export const IMAGE_MAX_ZOOM = 10;
export const IMAGE_ZOOM_STEP = 0.1;
export const IMAGE_WHEEL_STEP = 0.05;

export interface ImageSize {
  width: number;
  height: number;
}

export interface ImagePosition {
  x: number;
  y: number;
}

export interface ImageContainerBox {
  clientWidth: number;
  clientHeight: number;
}

export interface ImageContainerRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ImageMeasurableContainer extends ImageContainerBox {
  getBoundingClientRect(): ImageContainerRect;
}

export interface ImageTouchPoint {
  clientX: number;
  clientY: number;
}

export interface ImageTouchEventLike {
  touches: ArrayLike<ImageTouchPoint>;
  preventDefault?(): void;
}

export interface ImageWheelEventLike {
  deltaY: number;
  clientX: number;
  clientY: number;
  preventDefault?(): void;
  stopPropagation?(): void;
}

export interface ImageViewportState {
  zoom: number;
  rotation: number;
  position: ImagePosition;
  isDragging: boolean;
  naturalSize: ImageSize;
}

export interface ImageViewportControllerOptions {
  /** 调用 fitToContainer 时是否重置旋转角度为 0（默认 false，仅 resetView 时或显式开启时重置） */
  resetRotationOnFit?: boolean;
}

export interface ImageViewportController {
  getState(): Readonly<ImageViewportState>;
  subscribe(listener: (state: Readonly<ImageViewportState>) => void): () => void;
  resetForNewImage(): void;
  setNaturalSize(width: number, height: number, container?: ImageContainerBox | null): void;
  fitToContainer(container: ImageContainerBox | null): void;
  zoomIn(): void;
  zoomOut(): void;
  rotateLeft(): void;
  rotateRight(): void;
  originalSize(): void;
  doubleClick(): void;
  clampPosition(
    pos: ImagePosition,
    currentZoom: number,
    container: ImageContainerBox | null,
  ): ImagePosition;
  handleMouseDown(e: { button: number; clientX: number; clientY: number }): void;
  handleMouseMove(
    e: { clientX: number; clientY: number },
    container: ImageContainerBox | null,
  ): void;
  handleMouseUp(): void;
  handleWheel(e: ImageWheelEventLike, container: ImageMeasurableContainer | null): void;
  handleTouchStart(e: ImageTouchEventLike): void;
  handleTouchMove(
    e: ImageTouchEventLike,
    container: ImageMeasurableContainer | null,
  ): void;
  handleTouchEnd(): void;
  bindContainer(container: HTMLElement): () => void;
}

function clampZoom(zoom: number): number {
  return Math.max(IMAGE_MIN_ZOOM, Math.min(IMAGE_MAX_ZOOM, zoom));
}

function normalizeRotation(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/**
 * 拼接图片视图的 CSS transform 字符串。
 */
export function getImageTransformCss(
  state: Pick<ImageViewportState, 'position' | 'zoom' | 'rotation'>,
): string {
  return `translate(${state.position.x}px, ${state.position.y}px) scale(${state.zoom}) rotate(${state.rotation}deg)`;
}

/**
 * 创建图片视口控制器（框架无关）：
 * 统一管理缩放、旋转、平移、自适应窗口、滚轮与触屏双指缩放逻辑。
 */
export function createImageViewportController(
  options: ImageViewportControllerOptions = {},
): ImageViewportController {
  const { resetRotationOnFit = false } = options;

  let state: ImageViewportState = {
    zoom: 1,
    rotation: 0,
    position: { x: 0, y: 0 },
    isDragging: false,
    naturalSize: { width: 0, height: 0 },
  };

  let dragStart: ImagePosition = { x: 0, y: 0 };
  let isTouchDevice = false;
  let touchStartDistance = 0;
  let touchStartZoom = 1;
  let touchStartPos: ImagePosition = { x: 0, y: 0 };
  let lastTapTime = 0;

  const listeners = new Set<(next: Readonly<ImageViewportState>) => void>();

  const setState = (patch: Partial<ImageViewportState>) => {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener(state));
  };

  const clampPosition = (
    pos: ImagePosition,
    currentZoom: number,
    container: ImageContainerBox | null,
  ): ImagePosition => {
    if (!container || state.naturalSize.width === 0) return pos;

    const containerW = container.clientWidth;
    const containerH = container.clientHeight;
    const imgW = state.naturalSize.width * currentZoom;
    const imgH = state.naturalSize.height * currentZoom;

    // 至少保留 margin px 的图片在视口内
    const margin = Math.min(80, containerW * 0.15, containerH * 0.15);
    const rangeX = (containerW + imgW) / 2 - margin;
    const rangeY = (containerH + imgH) / 2 - margin;

    return {
      x: rangeX > 0 ? Math.max(-rangeX, Math.min(rangeX, pos.x)) : 0,
      y: rangeY > 0 ? Math.max(-rangeY, Math.min(rangeY, pos.y)) : 0,
    };
  };

  const fitToContainer = (container: ImageContainerBox | null) => {
    const { width, height } = state.naturalSize;
    if (!container || width <= 0 || height <= 0) return;

    const scaleX = container.clientWidth / width;
    const scaleY = container.clientHeight / height;
    const newZoom = clampZoom(Math.min(scaleX, scaleY));

    setState({
      zoom: newZoom,
      position: { x: 0, y: 0 },
      ...(resetRotationOnFit ? { rotation: 0 } : {}),
    });
  };

  const handleWheel = (
    e: ImageWheelEventLike,
    container: ImageMeasurableContainer | null,
  ) => {
    e.preventDefault?.();
    e.stopPropagation?.();
    if (!container) return;

    const rect = container.getBoundingClientRect();
    const mouseX = e.clientX - rect.left - rect.width / 2;
    const mouseY = e.clientY - rect.top - rect.height / 2;

    const delta = e.deltaY > 0 ? -IMAGE_WHEEL_STEP : IMAGE_WHEEL_STEP;
    const prevZoom = state.zoom;
    const newZoom = clampZoom(prevZoom + delta);
    const scale = newZoom / prevZoom;

    const nextPosition = clampPosition(
      {
        x: mouseX - scale * (mouseX - state.position.x),
        y: mouseY - scale * (mouseY - state.position.y),
      },
      newZoom,
      container,
    );

    setState({ zoom: newZoom, position: nextPosition });
  };

  const handleTouchStart = (e: ImageTouchEventLike) => {
    isTouchDevice = true;
    e.preventDefault?.();

    const touches = e.touches;
    if (touches.length === 1) {
      dragStart = {
        x: touches[0].clientX - state.position.x,
        y: touches[0].clientY - state.position.y,
      };

      const now = Date.now();
      if (now - lastTapTime < 300) {
        setState({ isDragging: true, position: { x: 0, y: 0 }, zoom: 1 });
      } else {
        setState({ isDragging: true });
      }
      lastTapTime = now;
    } else if (touches.length === 2) {
      const distance = Math.hypot(
        touches[1].clientX - touches[0].clientX,
        touches[1].clientY - touches[0].clientY,
      );
      touchStartDistance = distance;
      touchStartZoom = state.zoom;
      touchStartPos = { ...state.position };
      setState({ isDragging: false });
    }
  };

  const handleTouchMove = (
    e: ImageTouchEventLike,
    container: ImageMeasurableContainer | null,
  ) => {
    e.preventDefault?.();

    const touches = e.touches;
    if (touches.length === 1 && state.isDragging) {
      const nextPosition = clampPosition(
        {
          x: touches[0].clientX - dragStart.x,
          y: touches[0].clientY - dragStart.y,
        },
        state.zoom,
        container,
      );
      setState({ position: nextPosition });
    } else if (touches.length === 2) {
      if (!container || touchStartDistance <= 0) return;

      const distance = Math.hypot(
        touches[1].clientX - touches[0].clientX,
        touches[1].clientY - touches[0].clientY,
      );

      // 最小距离变化阈值，防止抖动
      if (Math.abs(distance - touchStartDistance) < 5) return;

      const scale = distance / touchStartDistance;
      const newZoom = clampZoom(touchStartZoom * scale);

      // 双指中心点作为缩放原点：相对 touchStartZoom 计算，避免帧间累积漂移
      const rect = container.getBoundingClientRect();
      const centerX = (touches[0].clientX + touches[1].clientX) / 2 - rect.left - rect.width / 2;
      const centerY = (touches[0].clientY + touches[1].clientY) / 2 - rect.top - rect.height / 2;
      const zoomScale = newZoom / touchStartZoom;

      const nextPosition = clampPosition(
        {
          x: centerX - zoomScale * (centerX - touchStartPos.x),
          y: centerY - zoomScale * (centerY - touchStartPos.y),
        },
        newZoom,
        container,
      );

      setState({ zoom: newZoom, position: nextPosition });
    }
  };

  const handleTouchEnd = () => {
    touchStartDistance = 0;
    if (state.isDragging) {
      setState({ isDragging: false });
    }
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    resetForNewImage() {
      dragStart = { x: 0, y: 0 };
      touchStartDistance = 0;
      setState({
        zoom: 1,
        rotation: 0,
        position: { x: 0, y: 0 },
        isDragging: false,
        naturalSize: { width: 0, height: 0 },
      });
    },
    setNaturalSize(width, height, container) {
      const nextSize = { width, height };
      if (!container || width <= 0 || height <= 0) {
        setState({ naturalSize: nextSize });
        return;
      }
      const scaleX = container.clientWidth / width;
      const scaleY = container.clientHeight / height;
      const newZoom = clampZoom(Math.min(scaleX, scaleY));
      setState({
        naturalSize: nextSize,
        zoom: newZoom,
        position: { x: 0, y: 0 },
      });
    },
    fitToContainer,
    zoomIn() {
      setState({ zoom: clampZoom(state.zoom + IMAGE_ZOOM_STEP) });
    },
    zoomOut() {
      setState({ zoom: clampZoom(state.zoom - IMAGE_ZOOM_STEP) });
    },
    rotateLeft() {
      setState({ rotation: normalizeRotation(state.rotation - 90) });
    },
    rotateRight() {
      setState({ rotation: normalizeRotation(state.rotation + 90) });
    },
    originalSize() {
      setState({ zoom: 1, rotation: 0, position: { x: 0, y: 0 } });
    },
    doubleClick() {
      setState({ zoom: 1, position: { x: 0, y: 0 } });
    },
    clampPosition,
    handleMouseDown(e) {
      if (isTouchDevice || e.button !== 0) return;
      dragStart = {
        x: e.clientX - state.position.x,
        y: e.clientY - state.position.y,
      };
      setState({ isDragging: true });
    },
    handleMouseMove(e, container) {
      if (isTouchDevice || !state.isDragging) return;
      const nextPosition = clampPosition(
        {
          x: e.clientX - dragStart.x,
          y: e.clientY - dragStart.y,
        },
        state.zoom,
        container,
      );
      setState({ position: nextPosition });
    },
    handleMouseUp() {
      if (isTouchDevice) return;
      if (state.isDragging) {
        setState({ isDragging: false });
      }
    },
    handleWheel,
    handleTouchStart,
    handleTouchMove,
    handleTouchEnd,
    bindContainer(container) {
      const onWheel = (e: WheelEvent) => handleWheel(e, container);
      const onTouchStart = (e: TouchEvent) => handleTouchStart(e);
      const onTouchMove = (e: TouchEvent) => handleTouchMove(e, container);
      const onTouchEnd = () => handleTouchEnd();

      container.addEventListener('wheel', onWheel, { passive: false });
      container.addEventListener('touchstart', onTouchStart, { passive: false });
      container.addEventListener('touchmove', onTouchMove, { passive: false });
      container.addEventListener('touchend', onTouchEnd);
      container.addEventListener('touchcancel', onTouchEnd);

      return () => {
        container.removeEventListener('wheel', onWheel);
        container.removeEventListener('touchstart', onTouchStart);
        container.removeEventListener('touchmove', onTouchMove);
        container.removeEventListener('touchend', onTouchEnd);
        container.removeEventListener('touchcancel', onTouchEnd);
      };
    },
  };
}
