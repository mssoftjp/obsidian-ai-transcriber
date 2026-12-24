import { SimpleProgressCalculator } from '../../../src/core/utils/SimpleProgressCalculator';

describe('SimpleProgressCalculator', () => {
	it.each([
		{ postProcessing: false, first: 13, last: 90 },
		{ postProcessing: true, first: 12, last: 70 }
	])('reports individual chunks with post-processing=$postProcessing', ({ postProcessing, first, last }) => {
		const calculator = new SimpleProgressCalculator(postProcessing);
		calculator.updateTotalChunks(25);
		expect(calculator.transcriptionProgress(0)).toBe(10);
		expect(calculator.transcriptionProgress(1)).toBe(first);
		expect(calculator.transcriptionProgress(24)).toBeLessThan(last);
		expect(calculator.transcriptionProgress(25)).toBe(last);
		expect(calculator.transcriptionProgress(26)).toBe(last);
	});
});
