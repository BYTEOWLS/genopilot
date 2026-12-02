import {defaultTheme, extendTheme, type ComponentTheme} from '@inkjs/ui';
import {infoColor} from './theme.js';

type AlertProps = {variant: 'info' | 'success' | 'error' | 'warning'};
const alert = defaultTheme.components.Alert as ComponentTheme;
const style = (name: string) => alert.styles?.[name] as (props: AlertProps) => Record<string, unknown>;

/** High-contrast informational feedback for dark terminals, without terminal dimming. */
export const inkTheme = extendTheme(defaultTheme, {
  components: {
    Spinner: {
      styles: {
        frame: () => ({
          color: infoColor,
          bold: true,
          dimColor: false,
        }),
        label: () => ({
          color: infoColor,
          bold: true,
          dimColor: false,
          wrap: 'truncate-end',
        }),
      },
    },
    Alert: {
      styles: {
        container: (props: AlertProps) => ({...style('container')(props), ...(props.variant === 'info' ? {borderColor: infoColor} : {})}),
        icon: (props: AlertProps) => ({...style('icon')(props), ...(props.variant === 'info' ? {color: infoColor} : {})}),
      },
    },
  },
});
