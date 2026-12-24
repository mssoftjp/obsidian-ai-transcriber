const HANDLE_WIDTH = 12;
const HANDLE_HEIGHT = 30;
const HANDLE_HIT_RADIUS = 15;
const EDGE_SNAP_WIDTH = 4;
const LABEL_PADDING = 2;
const LABEL_GAP = 8;

/**
 * Lightweight audio waveform visualizer with range selection
 * Using Web Audio API and Canvas for minimal dependencies
 */
export class AudioWaveformSelector {
	private canvas: HTMLCanvasElement;
	private ctx: CanvasRenderingContext2D;
	private duration = 0;
	private waveformData: { min: number; max: number }[] | null = null;
	private animationFrameId: number | null = null;
	private startTime = 0;
	private endTime = 0;
	private selectionActive = false;
	private isDragging = false;
	private dragType: 'start' | 'end' | 'range' | null = null;
	private dragOrigin = { x: 0, start: 0, end: 0 };
	private onRangeChange?: (start: number, end: number) => void;

	constructor(container: HTMLElement, width = 600, height = 100) {
		// Create canvas
		this.canvas = container.createEl('canvas');
		this.canvas.width = width;
		this.canvas.height = height;
		// Set canvas dimensions via properties
		this.canvas.className = 'audio-waveform-canvas ait-canvas-size ait-width-full ait-max-width-full';

		this.ctx = this.canvas.getContext('2d')!;

		// Add event listeners
		this.setupEventListeners();
	}

	/**
	 * Load audio buffer and draw waveform
	 */
	loadAudio(audioBuffer: AudioBuffer, mediaDuration = audioBuffer.duration): void {
		this.loadSamples(audioBuffer.getChannelData(0), mediaDuration);
	}

	loadSamples(data: Float32Array, mediaDuration: number): void {
		// Resampling the preview can change its duration slightly.
		this.duration = mediaDuration;
		this.startTime = 0;
		this.endTime = mediaDuration;
		this.precomputeWaveform(data);
		this.requestDraw();
	}

	/**
	 * Set range change callback
	 */
	setOnRangeChange(callback: (start: number, end: number) => void) {
		this.onRangeChange = callback;
	}

	/**
	 * Get current time range
	 */
	getTimeRange(): { start: number; end: number } {
		return { start: this.startTime, end: this.endTime };
	}

	/**
	 * Reflect field edits without notifying the drag handler or rounding the other endpoint
	 */
	setTimeRange(start: number, end: number) {
		if (!this.duration) {
			return;
		}

		this.startTime = Math.max(0, Math.min(start, this.duration));
		this.endTime = Math.max(this.startTime, Math.min(end, this.duration));
		this.requestDraw();
	}

	/**
	 * Show whether the range applies. An inactive waveform stays draggable.
	 */
	setSelectionActive(active: boolean) {
		this.selectionActive = active;
		this.requestDraw();
	}

	/**
	 * Draw waveform and selection
	 */
	private drawInternal() {
		if (!this.duration) {
			return;
		}

		const { width, height } = this.canvas;
		const ctx = this.ctx;

		// Clear canvas with proper background
		ctx.fillStyle = this.getCssVariable('--background-secondary', '#f5f5f5');
		ctx.fillRect(0, 0, width, height);

		// Draw center line
		ctx.strokeStyle = this.getCssVariable('--background-modifier-border', '#ccc');
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.moveTo(0, height / 2);
		ctx.lineTo(width, height / 2);
		ctx.stroke();

		// Draw waveform
		this.drawWaveform();

		// Draw selection overlay
		if (this.selectionActive) {
			this.drawSelection();
		}

		// Draw handles
		this.drawHandles();
	}

	private requestDraw() {
		const animationWindow = this.getWindow();
		this.animationFrameId ??= animationWindow.requestAnimationFrame(() => {
			this.drawInternal();
			this.animationFrameId = null;
		});
	}

	/**
	 * Draw audio waveform
	 */
	private drawWaveform() {
		if (!this.duration || !this.waveformData) {
			return;
		}

		const { width, height } = this.canvas;
		const ctx = this.ctx;
		const amp = height / 2;

		// Draw waveform as filled shape
		ctx.fillStyle = this.getCssVariable('--text-normal', '#333');
		ctx.globalAlpha = 0.7;

		for (let i = 0; i < width; i++) {
			const range = this.waveformData[i];
			if (!range) {
				continue;
			}

			const { min, max } = range;

			// Draw vertical line for this sample
			const minY = (1 + min) * amp;
			const maxY = (1 + max) * amp;
			const h = Math.abs(maxY - minY);

			if (h > 0.5) {
				ctx.fillRect(i, minY, 1, h);
			}
		}

		ctx.globalAlpha = 1.0;
	}

	private precomputeWaveform(data: Float32Array) {
		if (!this.duration) {
			return;
		}

		const { width } = this.canvas;
		const step = Math.ceil(data.length / width);

		this.waveformData = new Array<{ min: number; max: number }>(width);

		for (let i = 0; i < width; i++) {
			let min = 1.0;
			let max = -1.0;

			for (let j = 0; j < step; j++) {
				const datum = data[(i * step) + j];
				if (datum === undefined) {
					break;
				}
				if (datum < min) {
					min = datum;
				}
				if (datum > max) {
					max = datum;
				}
			}

			this.waveformData[i] = { min, max };
		}
	}

	/**
	 * Draw selection area
	 */
	private drawSelection() {
		if (!this.duration) {
			return;
		}

		const { width, height } = this.canvas;
		const ctx = this.ctx;
		const duration = this.duration;

		const startX = (this.startTime / duration) * width;
		const endX = (this.endTime / duration) * width;

		// Draw selection area
		ctx.fillStyle = this.getCssVariable('--interactive-accent', '#7c3aed');
		ctx.globalAlpha = 0.2;
		ctx.fillRect(startX, 0, endX - startX, height);
		ctx.globalAlpha = 1.0;

		// Draw selection borders
		ctx.strokeStyle = this.getCssVariable('--interactive-accent', '#7c3aed');
		ctx.lineWidth = 2;
		ctx.beginPath();
		ctx.moveTo(startX, 0);
		ctx.lineTo(startX, height);
		ctx.moveTo(endX, 0);
		ctx.lineTo(endX, height);
		ctx.stroke();
	}

	/**
	 * Draw draggable handles
	 */
	private drawHandles() {
		if (!this.duration) {
			return;
		}

		const { width, height } = this.canvas;
		const ctx = this.ctx;
		const { startX, endX } = this.getHandlePositions();

		// Muted handles show that the waveform can be dragged before a range applies.
		ctx.fillStyle = this.selectionActive
			? this.getCssVariable('--interactive-accent', '#7c3aed')
			: this.getCssVariable('--text-faint', '#999');
		ctx.globalAlpha = this.selectionActive ? 1.0 : 0.5;
		for (const x of [startX, endX]) {
			const left = Math.max(0, Math.min(x - HANDLE_WIDTH / 2, width - HANDLE_WIDTH));
			ctx.fillRect(left, height / 2 - HANDLE_HEIGHT / 2, HANDLE_WIDTH, HANDLE_HEIGHT);
		}
		ctx.globalAlpha = 1.0;

		if (this.selectionActive) {
			this.drawTimeLabels(startX, endX);
		}
	}

	/**
	 * Draw both time labels inside the canvas without overlapping each other
	 */
	private drawTimeLabels(startX: number, endX: number) {
		const { width, height } = this.canvas;
		const ctx = this.ctx;
		ctx.fillStyle = this.getCssVariable('--text-normal', '#333');
		ctx.font = '12px sans-serif';
		ctx.textAlign = 'left';

		const startText = this.formatTime(this.startTime);
		const endText = this.formatTime(this.endTime);
		const startWidth = ctx.measureText(startText).width;
		const endWidth = ctx.measureText(endText).width;
		const clampLeft = (left: number, labelWidth: number) =>
			Math.max(LABEL_PADDING, Math.min(left, width - labelWidth - LABEL_PADDING));

		let startLeft = clampLeft(startX - startWidth / 2, startWidth);
		let endLeft = clampLeft(endX - endWidth / 2, endWidth);
		if (startLeft + startWidth + LABEL_GAP > endLeft) {
			const pairWidth = startWidth + LABEL_GAP + endWidth;
			startLeft = clampLeft((startX + endX - pairWidth) / 2, pairWidth);
			endLeft = startLeft + startWidth + LABEL_GAP;
		}

		ctx.fillText(startText, startLeft, height - 5);
		ctx.fillText(endText, endLeft, height - 5);
	}

	private getHandlePositions(): { startX: number; endX: number } {
		const { width } = this.canvas;
		return {
			startX: (this.startTime / this.duration) * width,
			endX: (this.endTime / this.duration) * width
		};
	}

	/**
	 * Setup mouse event listeners
	 */
	private setupEventListeners() {
		this.canvas.addEventListener('mousedown', this.handleMouseDown);
		this.canvas.addEventListener('mousemove', this.handleMouseMove);
		this.canvas.addEventListener('mouseup', this.handleMouseUp);
		this.canvas.addEventListener('mouseleave', this.handleMouseLeave);

		// Touch events for mobile
		this.canvas.addEventListener('touchstart', this.handleTouchStart, { passive: false });
		this.canvas.addEventListener('touchmove', this.handleTouchMove, { passive: false });
		this.canvas.addEventListener('touchend', this.handleTouchEnd, { passive: false });
	}

	private getCanvasX(e: MouseEvent): number {
		const rect = this.canvas.getBoundingClientRect();
		return (e.clientX - rect.left) * (this.canvas.width / rect.width); // Handle canvas scaling
	}

	private getDragTypeAt(x: number): 'start' | 'end' | 'range' | null {
		const { startX, endX } = this.getHandlePositions();
		if (Math.min(Math.abs(x - startX), Math.abs(x - endX)) < HANDLE_HIT_RADIUS) {
			// Pick the nearer handle so both stay reachable in a short selection.
			return x <= (startX + endX) / 2 ? 'start' : 'end';
		}
		return x > startX && x < endX ? 'range' : null;
	}

	private handleMouseDown = (e: MouseEvent): void => {
		if (!this.duration) {
			return;
		}

		const x = this.getCanvasX(e);
		this.dragType = this.getDragTypeAt(x);
		this.isDragging = this.dragType !== null;
		if (!this.isDragging) {
			return;
		}

		this.dragOrigin = { x, start: this.startTime, end: this.endTime };
		this.canvas.classList.remove('ait-cursor-default', 'ait-cursor-grab', 'ait-cursor-ew-resize');
		this.canvas.classList.add('ait-cursor-grabbing');
	};

	private handleMouseMove = (e: MouseEvent): void => {
		if (!this.duration) {
			return;
		}

		const x = this.getCanvasX(e);
		if (!this.isDragging) {
			const target = this.getDragTypeAt(x);
			this.canvas.classList.remove(
				'ait-cursor-default', 'ait-cursor-grab', 'ait-cursor-ew-resize', 'ait-cursor-grabbing'
			);
			if (target === null) {
				this.canvas.classList.add('ait-cursor-default');
			} else {
				this.canvas.classList.add(target === 'range' ? 'ait-cursor-grab' : 'ait-cursor-ew-resize');
			}
			return;
		}

		const { start, end } = this.getDraggedRange(x);
		if (start === this.startTime && end === this.endTime) {
			return;
		}
		this.startTime = start;
		this.endTime = end;
		this.requestDraw();
		this.onRangeChange?.(start, end);
	};

	/**
	 * Drag in whole seconds to match the time fields, keeping the fractional end of the media reachable
	 */
	private getDraggedRange(x: number): { start: number; end: number } {
		const { width } = this.canvas;
		const { duration, dragOrigin: origin } = this;
		const delta = ((x - origin.x) / width) * duration;
		if (delta === 0) {
			return { start: origin.start, end: origin.end };
		}

		if (this.dragType === 'range') {
			const shift = Math.round(delta);
			if (shift === 0) {
				return { start: origin.start, end: origin.end };
			}
			// Rounding up can pass a fractional end before the pointer does.
			if (origin.end + Math.max(delta, shift) >= duration) {
				const start = Math.max(origin.start, Math.floor(duration - (origin.end - origin.start)));
				return { start, end: duration };
			}
			const start = Math.max(0, origin.start + shift);
			if (start === origin.start) {
				return { start: origin.start, end: origin.end };
			}
			return { start, end: Math.max(start + 1, Math.floor(origin.end + start - origin.start)) };
		}

		const atStart = x <= EDGE_SNAP_WIDTH;
		const atEnd = x >= width - EDGE_SNAP_WIDTH;
		if (this.dragType === 'start') {
			const latest = Math.max(0, Math.ceil(origin.end) - 1);
			const target = atStart ? 0 : Math.round(origin.start + delta);
			return { start: Math.max(0, Math.min(target, latest)), end: origin.end };
		}

		const target = origin.end + delta;
		const lastSecond = Math.floor(duration);
		const end = atEnd || target >= (lastSecond + duration) / 2
			? duration
			: Math.min(Math.round(target), lastSecond);
		return { start: origin.start, end: Math.min(duration, Math.max(end, origin.start + 1)) };
	}

	private handleMouseLeave = (e: MouseEvent): void => {
		// A fast drag can leave before a move event reaches the edge.
		if (this.isDragging) {
			this.handleMouseMove(e);
		}
		this.handleMouseUp();
	};

	private handleMouseUp = (): void => {
		this.isDragging = false;
		this.dragType = null;
		this.canvas.classList.remove('ait-cursor-grab', 'ait-cursor-ew-resize', 'ait-cursor-grabbing');
		this.canvas.classList.add('ait-cursor-default');
	};

	// Touch event handlers
	private handleTouchStart = (e: TouchEvent): void => {
		e.preventDefault();
		const touch = e.touches[0];
		if (!touch) {
			return;
		}
		const mouseEvent = new MouseEvent('mousedown', {
			clientX: touch.clientX,
			clientY: touch.clientY
		});
		this.handleMouseDown(mouseEvent);
	};

	private handleTouchMove = (e: TouchEvent): void => {
		e.preventDefault();
		const touch = e.touches[0];
		if (!touch) {
			return;
		}
		const mouseEvent = new MouseEvent('mousemove', {
			clientX: touch.clientX,
			clientY: touch.clientY
		});
		this.handleMouseMove(mouseEvent);
	};

	private handleTouchEnd = (e: TouchEvent): void => {
		e.preventDefault();
		this.handleMouseUp();
	};

	private getWindow(): Window {
		return this.canvas.ownerDocument.defaultView ?? activeWindow;
	}

	private getCssVariable(name: string, fallback: string): string {
		const value = this.getWindow()
			.getComputedStyle(this.canvas.ownerDocument.documentElement)
			.getPropertyValue(name)
			.trim();
		return value || fallback;
	}

	/**
	 * Format time as M:SS, or H:MM:SS from one hour
	 */
	private formatTime(seconds: number): string {
		const hours = Math.floor(seconds / 3600);
		const mins = Math.floor((seconds % 3600) / 60);
		const secs = Math.floor(seconds % 60).toString().padStart(2, '0');
		return hours > 0
			? `${hours}:${mins.toString().padStart(2, '0')}:${secs}`
			: `${mins}:${secs}`;
	}

	/**
	 * Cleanup
	 */
	destroy() {
		if (this.animationFrameId !== null) {
			this.getWindow().cancelAnimationFrame(this.animationFrameId);
			this.animationFrameId = null;
		}
		this.canvas.remove();
	}
}
