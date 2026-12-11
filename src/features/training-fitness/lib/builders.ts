// Turns the chart models into uPlot options with colours read from Astryx tokens now, so
// a redraw after a light/dark switch picks up the new colours.
import { resolveColour, sportColour } from '../../../shared/lib/tokens';
import {
  chartData,
  chartOptions,
  type LoadModel,
  loadSeries,
  TREND_TOKENS,
  type TrendChartBuilder,
  type Vo2Model,
  vo2Series,
} from './chart';

function axisColours() {
  return { axis: resolveColour(TREND_TOKENS.axis), grid: resolveColour(TREND_TOKENS.grid) };
}

export const buildVo2Chart: TrendChartBuilder<Vo2Model> = (model, size, onCursor) => {
  const columns = model.series.map((s) => s.values);
  return {
    options: chartOptions({
      dates: model.dates,
      values: columns.flat(),
      series: vo2Series(model, sportColour),
      bands: [],
      colours: axisColours(),
      size,
      onCursor,
    }),
    data: chartData(model.dates, columns),
  };
};

export const buildLoadChart: TrendChartBuilder<LoadModel> = (model, size, onCursor) => {
  const { series, bands } = loadSeries({
    load: resolveColour(TREND_TOKENS.load),
    tunnel: resolveColour(TREND_TOKENS.tunnel),
  });
  const columns = [model.tunnelMin, model.tunnelMax, model.load];
  return {
    options: chartOptions({
      dates: model.dates,
      values: columns.flat(),
      series,
      bands,
      colours: axisColours(),
      size,
      onCursor,
    }),
    data: chartData(model.dates, columns),
  };
};
