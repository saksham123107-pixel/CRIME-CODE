// installer/setup/InstallerTheme.cs
using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using Ellipse = System.Windows.Shapes.Ellipse;
using WpfPath = System.Windows.Shapes.Path;

namespace CrimeCodeSetup
{
    internal static class InstallerTheme
    {
        // Understated Matte Dark Palette — inspired by native developer tools (Linear / VS Code / Zed)
        public static readonly Color BgWindowColor = Color.FromRgb(13, 13, 16);        // #0D0D10
        public static readonly Color BgSidebarColor = Color.FromRgb(10, 10, 13);       // #0A0A0D
        public static readonly Color BgSurfaceColor = Color.FromRgb(19, 19, 23);       // #131317
        public static readonly Color BgLogColor = Color.FromRgb(9, 9, 11);             // #09090B
        public static readonly Color BorderColor = Color.FromRgb(34, 34, 41);          // #222229
        public static readonly Color BorderFocusColor = Color.FromRgb(56, 56, 68);     // #383844
        public static readonly Color TextPrimaryColor = Color.FromRgb(242, 242, 244);  // #F2F2F4
        public static readonly Color TextSecondaryColor = Color.FromRgb(154, 154, 166);// #9A9AA6
        public static readonly Color TextMutedColor = Color.FromRgb(104, 104, 116);    // #686874
        public static readonly Color AccentLightColor = Color.FromRgb(238, 238, 242);  // #EEEEF2
        public static readonly Color AccentDangerColor = Color.FromRgb(220, 38, 68);   // #DC2644
        public static readonly Color AccentSuccessColor = Color.FromRgb(16, 185, 129); // #10B981

        public static readonly SolidColorBrush BgWindow = Frozen(BgWindowColor);
        public static readonly SolidColorBrush BgSidebar = Frozen(BgSidebarColor);
        public static readonly SolidColorBrush BgSurface = Frozen(BgSurfaceColor);
        public static readonly SolidColorBrush BgLog = Frozen(BgLogColor);
        public static readonly SolidColorBrush BorderSubtle = Frozen(BorderColor);
        public static readonly SolidColorBrush BorderStrong = Frozen(BorderFocusColor);
        public static readonly SolidColorBrush TextPrimary = Frozen(TextPrimaryColor);
        public static readonly SolidColorBrush TextSecondary = Frozen(TextSecondaryColor);
        public static readonly SolidColorBrush TextMuted = Frozen(TextMutedColor);
        public static readonly SolidColorBrush AccentLight = Frozen(AccentLightColor);
        public static readonly SolidColorBrush AccentDanger = Frozen(AccentDangerColor);
        public static readonly SolidColorBrush AccentSuccess = Frozen(AccentSuccessColor);

        public static readonly FontFamily UiFont = new FontFamily("Segoe UI Variable Text, Segoe UI");
        public static readonly FontFamily MonoFont = new FontFamily("Cascadia Mono, Consolas");

        private static SolidColorBrush Frozen(Color c)
        {
            SolidColorBrush b = new SolidColorBrush(c);
            b.Freeze();
            return b;
        }

        public static ResourceDictionary BuildResources()
        {
            const string xaml = @"
<ResourceDictionary xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation'
                    xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml'>

  <!-- Primary Action Button -->
  <Style x:Key='PrimaryButton' TargetType='Button'>
    <Setter Property='Foreground' Value='#0B0B0E'/>
    <Setter Property='FontSize' Value='12.5'/>
    <Setter Property='FontWeight' Value='SemiBold'/>
    <Setter Property='Padding' Value='20,8'/>
    <Setter Property='MinWidth' Value='96'/>
    <Setter Property='Cursor' Value='Hand'/>
    <Setter Property='SnapsToDevicePixels' Value='True'/>
    <Setter Property='Template'>
      <Setter.Value>
        <ControlTemplate TargetType='Button'>
          <Border x:Name='Bd'
                  Background='#EDEDEF'
                  BorderBrush='#F8F8FA'
                  BorderThickness='1'
                  CornerRadius='6'
                  Padding='{TemplateBinding Padding}'
                  RenderTransformOrigin='0.5,0.5'>
            <Border.RenderTransform>
              <ScaleTransform ScaleX='1' ScaleY='1'/>
            </Border.RenderTransform>
            <ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>
          </Border>
          <ControlTemplate.Triggers>
            <Trigger Property='IsMouseOver' Value='True'>
              <Trigger.EnterActions>
                <BeginStoryboard>
                  <Storyboard>
                    <ColorAnimation Storyboard.TargetName='Bd'
                                    Storyboard.TargetProperty='(Border.Background).(SolidColorBrush.Color)'
                                    To='#FFFFFF' Duration='0:0:0.12'/>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.EnterActions>
              <Trigger.ExitActions>
                <BeginStoryboard>
                  <Storyboard>
                    <ColorAnimation Storyboard.TargetName='Bd'
                                    Storyboard.TargetProperty='(Border.Background).(SolidColorBrush.Color)'
                                    To='#EDEDEF' Duration='0:0:0.14'/>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.ExitActions>
            </Trigger>
            <Trigger Property='IsPressed' Value='True'>
              <Trigger.EnterActions>
                <BeginStoryboard>
                  <Storyboard>
                    <DoubleAnimation Storyboard.TargetName='Bd'
                                     Storyboard.TargetProperty='(UIElement.RenderTransform).(ScaleTransform.ScaleX)'
                                     To='0.975' Duration='0:0:0.06'/>
                    <DoubleAnimation Storyboard.TargetName='Bd'
                                     Storyboard.TargetProperty='(UIElement.RenderTransform).(ScaleTransform.ScaleY)'
                                     To='0.975' Duration='0:0:0.06'/>
                    <ColorAnimation Storyboard.TargetName='Bd'
                                    Storyboard.TargetProperty='(Border.Background).(SolidColorBrush.Color)'
                                    To='#D6D6DC' Duration='0:0:0.06'/>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.EnterActions>
              <Trigger.ExitActions>
                <BeginStoryboard>
                  <Storyboard>
                    <DoubleAnimation Storyboard.TargetName='Bd'
                                     Storyboard.TargetProperty='(UIElement.RenderTransform).(ScaleTransform.ScaleX)'
                                     To='1.0' Duration='0:0:0.14'>
                      <DoubleAnimation.EasingFunction><CubicEase EasingMode='EaseOut'/></DoubleAnimation.EasingFunction>
                    </DoubleAnimation>
                    <DoubleAnimation Storyboard.TargetName='Bd'
                                     Storyboard.TargetProperty='(UIElement.RenderTransform).(ScaleTransform.ScaleY)'
                                     To='1.0' Duration='0:0:0.14'>
                      <DoubleAnimation.EasingFunction><CubicEase EasingMode='EaseOut'/></DoubleAnimation.EasingFunction>
                    </DoubleAnimation>
                    <ColorAnimation Storyboard.TargetName='Bd'
                                    Storyboard.TargetProperty='(Border.Background).(SolidColorBrush.Color)'
                                    To='#EDEDEF' Duration='0:0:0.14'/>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.ExitActions>
            </Trigger>
            <Trigger Property='IsEnabled' Value='False'>
              <Setter TargetName='Bd' Property='Background' Value='#24242C'/>
              <Setter TargetName='Bd' Property='BorderBrush' Value='#2C2C35'/>
              <Setter Property='Foreground' Value='#686874'/>
            </Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>

  <!-- Destructive Uninstall Button -->
  <Style x:Key='DangerButton' TargetType='Button'>
    <Setter Property='Foreground' Value='#FFFFFF'/>
    <Setter Property='FontSize' Value='12.5'/>
    <Setter Property='FontWeight' Value='SemiBold'/>
    <Setter Property='Padding' Value='20,8'/>
    <Setter Property='MinWidth' Value='96'/>
    <Setter Property='Cursor' Value='Hand'/>
    <Setter Property='Template'>
      <Setter.Value>
        <ControlTemplate TargetType='Button'>
          <Border x:Name='Bd'
                  Background='#DC2644'
                  BorderBrush='#EA3A57'
                  BorderThickness='1'
                  CornerRadius='6'
                  Padding='{TemplateBinding Padding}'
                  RenderTransformOrigin='0.5,0.5'>
            <Border.RenderTransform>
              <ScaleTransform ScaleX='1' ScaleY='1'/>
            </Border.RenderTransform>
            <ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>
          </Border>
          <ControlTemplate.Triggers>
            <Trigger Property='IsMouseOver' Value='True'>
              <Trigger.EnterActions>
                <BeginStoryboard>
                  <Storyboard>
                    <ColorAnimation Storyboard.TargetName='Bd'
                                    Storyboard.TargetProperty='(Border.Background).(SolidColorBrush.Color)'
                                    To='#EB3452' Duration='0:0:0.12'/>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.EnterActions>
              <Trigger.ExitActions>
                <BeginStoryboard>
                  <Storyboard>
                    <ColorAnimation Storyboard.TargetName='Bd'
                                    Storyboard.TargetProperty='(Border.Background).(SolidColorBrush.Color)'
                                    To='#DC2644' Duration='0:0:0.14'/>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.ExitActions>
            </Trigger>
            <Trigger Property='IsPressed' Value='True'>
              <Trigger.EnterActions>
                <BeginStoryboard>
                  <Storyboard>
                    <DoubleAnimation Storyboard.TargetName='Bd'
                                     Storyboard.TargetProperty='(UIElement.RenderTransform).(ScaleTransform.ScaleX)'
                                     To='0.975' Duration='0:0:0.06'/>
                    <DoubleAnimation Storyboard.TargetName='Bd'
                                     Storyboard.TargetProperty='(UIElement.RenderTransform).(ScaleTransform.ScaleY)'
                                     To='0.975' Duration='0:0:0.06'/>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.EnterActions>
              <Trigger.ExitActions>
                <BeginStoryboard>
                  <Storyboard>
                    <DoubleAnimation Storyboard.TargetName='Bd'
                                     Storyboard.TargetProperty='(UIElement.RenderTransform).(ScaleTransform.ScaleX)'
                                     To='1.0' Duration='0:0:0.14'/>
                    <DoubleAnimation Storyboard.TargetName='Bd'
                                     Storyboard.TargetProperty='(UIElement.RenderTransform).(ScaleTransform.ScaleY)'
                                     To='1.0' Duration='0:0:0.14'/>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.ExitActions>
            </Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>

  <!-- Secondary Button -->
  <Style x:Key='SecondaryButton' TargetType='Button'>
    <Setter Property='Foreground' Value='#D0D0DA'/>
    <Setter Property='FontSize' Value='12.5'/>
    <Setter Property='FontWeight' Value='Normal'/>
    <Setter Property='Padding' Value='16,8'/>
    <Setter Property='MinWidth' Value='82'/>
    <Setter Property='Cursor' Value='Hand'/>
    <Setter Property='SnapsToDevicePixels' Value='True'/>
    <Setter Property='Template'>
      <Setter.Value>
        <ControlTemplate TargetType='Button'>
          <Border x:Name='Bd'
                  Background='#17171C'
                  BorderBrush='#282830'
                  BorderThickness='1'
                  CornerRadius='6'
                  Padding='{TemplateBinding Padding}'
                  RenderTransformOrigin='0.5,0.5'>
            <Border.RenderTransform>
              <ScaleTransform ScaleX='1' ScaleY='1'/>
            </Border.RenderTransform>
            <ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>
          </Border>
          <ControlTemplate.Triggers>
            <Trigger Property='IsMouseOver' Value='True'>
              <Setter Property='Foreground' Value='#F2F2F4'/>
              <Trigger.EnterActions>
                <BeginStoryboard>
                  <Storyboard>
                    <ColorAnimation Storyboard.TargetName='Bd'
                                    Storyboard.TargetProperty='(Border.Background).(SolidColorBrush.Color)'
                                    To='#202027' Duration='0:0:0.12'/>
                    <ColorAnimation Storyboard.TargetName='Bd'
                                    Storyboard.TargetProperty='(Border.BorderBrush).(SolidColorBrush.Color)'
                                    To='#3A3A46' Duration='0:0:0.12'/>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.EnterActions>
              <Trigger.ExitActions>
                <BeginStoryboard>
                  <Storyboard>
                    <ColorAnimation Storyboard.TargetName='Bd'
                                    Storyboard.TargetProperty='(Border.Background).(SolidColorBrush.Color)'
                                    To='#17171C' Duration='0:0:0.14'/>
                    <ColorAnimation Storyboard.TargetName='Bd'
                                    Storyboard.TargetProperty='(Border.BorderBrush).(SolidColorBrush.Color)'
                                    To='#282830' Duration='0:0:0.14'/>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.ExitActions>
            </Trigger>
            <Trigger Property='IsPressed' Value='True'>
              <Trigger.EnterActions>
                <BeginStoryboard>
                  <Storyboard>
                    <DoubleAnimation Storyboard.TargetName='Bd'
                                     Storyboard.TargetProperty='(UIElement.RenderTransform).(ScaleTransform.ScaleX)'
                                     To='0.975' Duration='0:0:0.06'/>
                    <DoubleAnimation Storyboard.TargetName='Bd'
                                     Storyboard.TargetProperty='(UIElement.RenderTransform).(ScaleTransform.ScaleY)'
                                     To='0.975' Duration='0:0:0.06'/>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.EnterActions>
              <Trigger.ExitActions>
                <BeginStoryboard>
                  <Storyboard>
                    <DoubleAnimation Storyboard.TargetName='Bd'
                                     Storyboard.TargetProperty='(UIElement.RenderTransform).(ScaleTransform.ScaleX)'
                                     To='1.0' Duration='0:0:0.14'/>
                    <DoubleAnimation Storyboard.TargetName='Bd'
                                     Storyboard.TargetProperty='(UIElement.RenderTransform).(ScaleTransform.ScaleY)'
                                     To='1.0' Duration='0:0:0.14'/>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.ExitActions>
            </Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>

  <!-- Subtle Link/Disclosure Button (e.g., Show details) -->
  <Style x:Key='GhostToggleButton' TargetType='Button'>
    <Setter Property='Foreground' Value='#8A8A98'/>
    <Setter Property='Background' Value='Transparent'/>
    <Setter Property='BorderThickness' Value='0'/>
    <Setter Property='FontSize' Value='11.5'/>
    <Setter Property='Cursor' Value='Hand'/>
    <Setter Property='Padding' Value='2,2'/>
    <Setter Property='Template'>
      <Setter.Value>
        <ControlTemplate TargetType='Button'>
          <Border Background='Transparent' Padding='{TemplateBinding Padding}'>
            <ContentPresenter VerticalAlignment='Center'/>
          </Border>
          <ControlTemplate.Triggers>
            <Trigger Property='IsMouseOver' Value='True'>
              <Setter Property='Foreground' Value='#E2E2EA'/>
            </Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>

  <!-- Titlebar Minimize Button -->
  <Style x:Key='CaptionButton' TargetType='Button'>
    <Setter Property='Width' Value='38'/>
    <Setter Property='Height' Value='30'/>
    <Setter Property='Foreground' Value='#80808E'/>
    <Setter Property='BorderThickness' Value='0'/>
    <Setter Property='Cursor' Value='Arrow'/>
    <Setter Property='Template'>
      <Setter.Value>
        <ControlTemplate TargetType='Button'>
          <Border x:Name='Bd' Background='#001C1C22' CornerRadius='5'>
            <ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>
          </Border>
          <ControlTemplate.Triggers>
            <Trigger Property='IsMouseOver' Value='True'>
              <Setter Property='Foreground' Value='#F2F2F4'/>
              <Trigger.EnterActions>
                <BeginStoryboard>
                  <Storyboard>
                    <ColorAnimation Storyboard.TargetName='Bd'
                                    Storyboard.TargetProperty='(Border.Background).(SolidColorBrush.Color)'
                                    To='#FF22222A' Duration='0:0:0.10'/>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.EnterActions>
              <Trigger.ExitActions>
                <BeginStoryboard>
                  <Storyboard>
                    <ColorAnimation Storyboard.TargetName='Bd'
                                    Storyboard.TargetProperty='(Border.Background).(SolidColorBrush.Color)'
                                    To='#001C1C22' Duration='0:0:0.12'/>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.ExitActions>
            </Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>

  <!-- Titlebar Close Button (Native Windows red hover) -->
  <Style x:Key='CaptionCloseButton' TargetType='Button'>
    <Setter Property='Width' Value='38'/>
    <Setter Property='Height' Value='30'/>
    <Setter Property='Foreground' Value='#80808E'/>
    <Setter Property='BorderThickness' Value='0'/>
    <Setter Property='Cursor' Value='Arrow'/>
    <Setter Property='Template'>
      <Setter.Value>
        <ControlTemplate TargetType='Button'>
          <Border x:Name='Bd' Background='#00C42B1C' CornerRadius='5'>
            <ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>
          </Border>
          <ControlTemplate.Triggers>
            <Trigger Property='IsMouseOver' Value='True'>
              <Setter Property='Foreground' Value='#FFFFFF'/>
              <Trigger.EnterActions>
                <BeginStoryboard>
                  <Storyboard>
                    <ColorAnimation Storyboard.TargetName='Bd'
                                    Storyboard.TargetProperty='(Border.Background).(SolidColorBrush.Color)'
                                    To='#FFC42B1C' Duration='0:0:0.10'/>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.EnterActions>
              <Trigger.ExitActions>
                <BeginStoryboard>
                  <Storyboard>
                    <ColorAnimation Storyboard.TargetName='Bd'
                                    Storyboard.TargetProperty='(Border.Background).(SolidColorBrush.Color)'
                                    To='#00C42B1C' Duration='0:0:0.12'/>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.ExitActions>
            </Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>

  <!-- Clean Matte CheckBox with Crisp Stroke Draw -->
  <Style x:Key='SetupCheckBox' TargetType='CheckBox'>
    <Setter Property='Foreground' Value='#DEDEE6'/>
    <Setter Property='FontSize' Value='12.5'/>
    <Setter Property='Cursor' Value='Hand'/>
    <Setter Property='Margin' Value='0,5,0,5'/>
    <Setter Property='Template'>
      <Setter.Value>
        <ControlTemplate TargetType='CheckBox'>
          <Grid Background='Transparent'>
            <Grid.ColumnDefinitions>
              <ColumnDefinition Width='Auto'/>
              <ColumnDefinition Width='*'/>
            </Grid.ColumnDefinitions>
            <Border x:Name='Box'
                    Width='16' Height='16'
                    CornerRadius='4'
                    Background='#0E0E12'
                    BorderBrush='#343440'
                    BorderThickness='1'
                    VerticalAlignment='Center'
                    Margin='0,0,10,0'>
              <Path x:Name='CheckMark'
                    Data='M 3.0,8.0 L 6.3,11.3 L 13.0,4.5'
                    Stroke='#0B0B0E'
                    StrokeThickness='1.8'
                    StrokeDashArray='16 16'
                    StrokeDashOffset='16'
                    StrokeStartLineCap='Round'
                    StrokeEndLineCap='Round'
                    StrokeLineJoin='Round'
                    Opacity='0'/>
            </Border>
            <ContentPresenter Grid.Column='1' VerticalAlignment='Center'/>
          </Grid>
          <ControlTemplate.Triggers>
            <Trigger Property='IsMouseOver' Value='True'>
              <Setter Property='Foreground' Value='#F4F4F6'/>
              <Trigger.EnterActions>
                <BeginStoryboard>
                  <Storyboard>
                    <ColorAnimation Storyboard.TargetName='Box'
                                    Storyboard.TargetProperty='(Border.BorderBrush).(SolidColorBrush.Color)'
                                    To='#58586A' Duration='0:0:0.12'/>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.EnterActions>
              <Trigger.ExitActions>
                <BeginStoryboard>
                  <Storyboard>
                    <ColorAnimation Storyboard.TargetName='Box'
                                    Storyboard.TargetProperty='(Border.BorderBrush).(SolidColorBrush.Color)'
                                    To='#343440' Duration='0:0:0.14'/>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.ExitActions>
            </Trigger>
            <Trigger Property='IsChecked' Value='True'>
              <Trigger.EnterActions>
                <BeginStoryboard>
                  <Storyboard>
                    <ColorAnimation Storyboard.TargetName='Box'
                                    Storyboard.TargetProperty='(Border.Background).(SolidColorBrush.Color)'
                                    To='#EDEDEF' Duration='0:0:0.12'/>
                    <ColorAnimation Storyboard.TargetName='Box'
                                    Storyboard.TargetProperty='(Border.BorderBrush).(SolidColorBrush.Color)'
                                    To='#EDEDEF' Duration='0:0:0.12'/>
                    <DoubleAnimation Storyboard.TargetName='CheckMark'
                                     Storyboard.TargetProperty='Opacity'
                                     To='1.0' Duration='0:0:0.06'/>
                    <DoubleAnimation Storyboard.TargetName='CheckMark'
                                     Storyboard.TargetProperty='StrokeDashOffset'
                                     From='16' To='0' Duration='0:0:0.16'>
                      <DoubleAnimation.EasingFunction><CubicEase EasingMode='EaseOut'/></DoubleAnimation.EasingFunction>
                    </DoubleAnimation>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.EnterActions>
              <Trigger.ExitActions>
                <BeginStoryboard>
                  <Storyboard>
                    <ColorAnimation Storyboard.TargetName='Box'
                                    Storyboard.TargetProperty='(Border.Background).(SolidColorBrush.Color)'
                                    To='#0E0E12' Duration='0:0:0.12'/>
                    <ColorAnimation Storyboard.TargetName='Box'
                                    Storyboard.TargetProperty='(Border.BorderBrush).(SolidColorBrush.Color)'
                                    To='#343440' Duration='0:0:0.12'/>
                    <DoubleAnimation Storyboard.TargetName='CheckMark'
                                     Storyboard.TargetProperty='Opacity'
                                     To='0.0' Duration='0:0:0.08'/>
                    <DoubleAnimation Storyboard.TargetName='CheckMark'
                                     Storyboard.TargetProperty='StrokeDashOffset'
                                     To='16' Duration='0:0:0.10'/>
                  </Storyboard>
                </BeginStoryboard>
              </Trigger.ExitActions>
            </Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>
</ResourceDictionary>";

            return (ResourceDictionary)XamlReader.Parse(xaml);
        }

        public static UIElement BuildAppMark(double size)
        {
            Border outer = new Border
            {
                Width = size,
                Height = size,
                CornerRadius = new CornerRadius(Math.Round(size * 0.24)),
                Background = new LinearGradientBrush(
                    Color.FromRgb(26, 26, 32),
                    Color.FromRgb(14, 14, 18),
                    new Point(0, 0),
                    new Point(1, 1)),
                BorderBrush = BorderStrong,
                BorderThickness = new Thickness(1)
            };

            Viewbox vb = new Viewbox
            {
                Width = size * 0.58,
                Height = size * 0.58,
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center
            };

            Canvas glyph = new Canvas { Width = 24, Height = 24 };

            WpfPath cOuter = new WpfPath
            {
                Data = Geometry.Parse("M 17.5,5.0 L 9.0,5.0 L 4.5,9.5 L 4.5,14.5 L 9.0,19.0 L 17.5,19.0"),
                Stroke = AccentLight,
                StrokeThickness = 2.3,
                StrokeStartLineCap = PenLineCap.Round,
                StrokeEndLineCap = PenLineCap.Round,
                StrokeLineJoin = PenLineJoin.Round
            };
            glyph.Children.Add(cOuter);

            WpfPath cInner = new WpfPath
            {
                Data = Geometry.Parse("M 15.5,9.5 L 11.2,9.5 L 9.5,11.2 L 9.5,12.8 L 11.2,14.5 L 15.5,14.5"),
                Stroke = Frozen(Color.FromRgb(150, 150, 165)),
                StrokeThickness = 1.8,
                StrokeStartLineCap = PenLineCap.Round,
                StrokeEndLineCap = PenLineCap.Round,
                StrokeLineJoin = PenLineJoin.Round
            };
            glyph.Children.Add(cInner);

            Ellipse dot = new Ellipse
            {
                Width = 3.8,
                Height = 3.8,
                Fill = AccentDanger
            };
            Canvas.SetLeft(dot, 18.2);
            Canvas.SetTop(dot, 10.1);
            glyph.Children.Add(dot);

            vb.Child = glyph;
            outer.Child = vb;
            return outer;
        }
    }
}
