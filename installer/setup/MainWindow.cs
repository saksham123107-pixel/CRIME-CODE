// installer/setup/MainWindow.cs
using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Effects;
using System.Windows.Threading;
using Ellipse = System.Windows.Shapes.Ellipse;
using WpfPath = System.Windows.Shapes.Path;

namespace CrimeCodeSetup
{
    internal sealed class MainWindow : Window
    {
        private readonly bool _uninstallMode;
        private readonly string _targetDir;
        private CancellationTokenSource _cts;
        private bool _isWorking;
        private bool _isClosing;
        private bool _detailsExpanded;
        private int _currentStep = -1;

        // Window shell
        private Border _outerShell;
        private ScaleTransform _shellScale;
        private TranslateTransform _shellTranslate;

        // 3-step sidebar indicators (Options -> Install -> Finish)
        private readonly Ellipse[] _stepDots = new Ellipse[3];
        private readonly SolidColorBrush[] _stepDotBrushes = new SolidColorBrush[3];
        private readonly TextBlock[] _stepLabels = new TextBlock[3];
        private readonly Border[] _stepLines = new Border[2];

        // Views
        private Grid _activeView;
        private Grid _optionsView;
        private Grid _progressView;
        private Grid _finishView;

        // Options controls
        private CheckBox _chkDesktop;
        private CheckBox _chkStartMenu;
        private CheckBox _chkPath;
        private CheckBox _chkLaunch;
        private Button _installBtn;

        // Progress controls
        private TextBlock _progressTitle;
        private TextBlock _progressPercentText;
        private TextBlock _progressFileText;
        private TextBlock _progressBytesText;
        private Border _progressBarTrack;
        private Border _progressBarFill;
        private TranslateTransform _shimmerTx;
        private Button _detailsToggleBtn;
        private Border _detailsLogContainer;
        private TextBox _consoleLogBox;
        private readonly StringBuilder _logBuffer = new StringBuilder();
        private double _targetPercent;
        private double _shownPercent;
        private bool _renderHooked;

        // Finish controls
        private WpfPath _finishCheckPath;
        private TextBlock _finishTitle;
        private TextBlock _finishSubtitle;
        private TextBlock _autoLaunchingNote;
        private StackPanel _finishButtons;

        public MainWindow(bool uninstallMode, string targetDir)
        {
            _uninstallMode = uninstallMode;
            _targetDir = string.IsNullOrWhiteSpace(targetDir)
                ? (uninstallMode ? InstallerEngine.ExistingInstallDirectory() : InstallerEngine.DefaultInstallDirectory())
                : Path.GetFullPath(targetDir);

            Title = uninstallMode ? "CrimeCode Uninstall" : "CrimeCode Setup";
            Width = 700;
            Height = 468;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            WindowStyle = WindowStyle.None;
            AllowsTransparency = true;
            Background = Brushes.Transparent;
            ResizeMode = ResizeMode.CanMinimize;
            FontFamily = InstallerTheme.UiFont;
            UseLayoutRounding = true;
            SnapsToDevicePixels = true;

            Resources.MergedDictionaries.Add(InstallerTheme.BuildResources());
            Content = BuildWindowRoot();

            _activeView = _optionsView;
            SetStep(0, false);

            Loaded += OnWindowLoaded;
            Closed += OnWindowClosed;
        }

        private void OnWindowLoaded(object sender, RoutedEventArgs e)
        {
            if (!_renderHooked)
            {
                CompositionTarget.Rendering += OnFrameTick;
                _renderHooked = true;
            }

            // Crisp, understated 180ms entrance settle
            CubicEase ease = new CubicEase { EasingMode = EasingMode.EaseOut };
            TimeSpan dur = TimeSpan.FromMilliseconds(190);

            _outerShell.BeginAnimation(UIElement.OpacityProperty, new DoubleAnimation(0.0, 1.0, dur) { EasingFunction = ease });
            _shellScale.BeginAnimation(ScaleTransform.ScaleXProperty, new DoubleAnimation(0.985, 1.0, dur) { EasingFunction = ease });
            _shellScale.BeginAnimation(ScaleTransform.ScaleYProperty, new DoubleAnimation(0.985, 1.0, dur) { EasingFunction = ease });
            _shellTranslate.BeginAnimation(TranslateTransform.YProperty, new DoubleAnimation(8.0, 0.0, dur) { EasingFunction = ease });

            // Subtle progress highlight sweep
            if (_shimmerTx != null)
            {
                DoubleAnimation sweep = new DoubleAnimation(-120, 480, TimeSpan.FromSeconds(1.6))
                {
                    RepeatBehavior = RepeatBehavior.Forever,
                    EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
                };
                _shimmerTx.BeginAnimation(TranslateTransform.XProperty, sweep);
            }
        }

        private void OnWindowClosed(object sender, EventArgs e)
        {
            if (_renderHooked)
            {
                CompositionTarget.Rendering -= OnFrameTick;
                _renderHooked = false;
            }
        }

        private void OnFrameTick(object sender, EventArgs e)
        {
            if (_progressView == null || _progressView.Visibility != Visibility.Visible)
                return;

            double delta = _targetPercent - _shownPercent;
            if (Math.Abs(delta) > 0.05)
            {
                _shownPercent += delta * 0.20;
                _progressPercentText.Text = string.Format("{0:0}%", Math.Round(_shownPercent));
            }
            else if (_shownPercent != _targetPercent)
            {
                _shownPercent = _targetPercent;
                _progressPercentText.Text = string.Format("{0:0}%", Math.Round(_shownPercent));
            }
        }

        private UIElement BuildWindowRoot()
        {
            Grid host = new Grid { Margin = new Thickness(16) };

            _shellScale = new ScaleTransform(0.985, 0.985);
            _shellTranslate = new TranslateTransform(0, 8);
            TransformGroup tg = new TransformGroup();
            tg.Children.Add(_shellScale);
            tg.Children.Add(_shellTranslate);

            _outerShell = new Border
            {
                Background = InstallerTheme.BgWindow,
                BorderBrush = InstallerTheme.BorderSubtle,
                BorderThickness = new Thickness(1),
                CornerRadius = new CornerRadius(10),
                Opacity = 0.0,
                RenderTransformOrigin = new Point(0.5, 0.5),
                RenderTransform = tg,
                Effect = new DropShadowEffect
                {
                    Color = Colors.Black,
                    BlurRadius = 26,
                    ShadowDepth = 8,
                    Opacity = 0.72
                }
            };

            Border clip = new Border
            {
                CornerRadius = new CornerRadius(9),
                ClipToBounds = true
            };

            Grid shellGrid = new Grid();
            shellGrid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(38) });
            shellGrid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

            shellGrid.Children.Add(BuildTitleBar());

            Grid body = new Grid();
            Grid.SetRow(body, 1);
            body.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(196) });
            body.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            body.Children.Add(BuildSidebar());
            body.Children.Add(BuildStage());

            shellGrid.Children.Add(body);
            clip.Child = shellGrid;
            _outerShell.Child = clip;
            host.Children.Add(_outerShell);
            return host;
        }

        private UIElement BuildTitleBar()
        {
            Border bar = new Border
            {
                Background = InstallerTheme.BgSidebar,
                BorderBrush = new SolidColorBrush(Color.FromRgb(24, 24, 29)),
                BorderThickness = new Thickness(0, 0, 0, 1),
                Padding = new Thickness(14, 0, 4, 0)
            };
            bar.MouseLeftButtonDown += (s, e) =>
            {
                if (e.ButtonState == MouseButtonState.Pressed)
                    DragMove();
            };

            Grid grid = new Grid();
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            StackPanel titleLeft = new StackPanel
            {
                Orientation = Orientation.Horizontal,
                VerticalAlignment = VerticalAlignment.Center
            };
            titleLeft.Children.Add(InstallerTheme.BuildAppMark(18));
            titleLeft.Children.Add(new TextBlock
            {
                Text = _uninstallMode ? "CrimeCode Uninstall" : "CrimeCode Setup",
                Foreground = InstallerTheme.TextSecondary,
                FontSize = 12,
                Margin = new Thickness(9, 0, 0, 0),
                VerticalAlignment = VerticalAlignment.Center
            });
            grid.Children.Add(titleLeft);

            StackPanel captionBtns = new StackPanel
            {
                Orientation = Orientation.Horizontal,
                VerticalAlignment = VerticalAlignment.Center
            };

            Button minBtn = new Button
            {
                Style = (Style)Resources["CaptionButton"],
                ToolTip = "Minimize",
                Content = new WpfPath
                {
                    Data = Geometry.Parse("M 0,5 L 10,5"),
                    StrokeThickness = 1.1,
                    HorizontalAlignment = HorizontalAlignment.Center,
                    VerticalAlignment = VerticalAlignment.Center
                }
            };
            // Bind path stroke to button foreground cleanly
            ((WpfPath)minBtn.Content).SetBinding(
                WpfPath.StrokeProperty,
                new System.Windows.Data.Binding("Foreground") { RelativeSource = new System.Windows.Data.RelativeSource(System.Windows.Data.RelativeSourceMode.FindAncestor, typeof(Button), 1) });
            minBtn.Click += (s, e) => WindowState = WindowState.Minimized;
            captionBtns.Children.Add(minBtn);

            Button closeBtn = new Button
            {
                Style = (Style)Resources["CaptionCloseButton"],
                ToolTip = "Close",
                Content = new WpfPath
                {
                    Data = Geometry.Parse("M 0,0 L 9,9 M 9,0 L 0,9"),
                    StrokeThickness = 1.1,
                    HorizontalAlignment = HorizontalAlignment.Center,
                    VerticalAlignment = VerticalAlignment.Center
                }
            };
            ((WpfPath)closeBtn.Content).SetBinding(
                WpfPath.StrokeProperty,
                new System.Windows.Data.Binding("Foreground") { RelativeSource = new System.Windows.Data.RelativeSource(System.Windows.Data.RelativeSourceMode.FindAncestor, typeof(Button), 1) });
            closeBtn.Click += (s, e) => RequestClose();
            captionBtns.Children.Add(closeBtn);

            Grid.SetColumn(captionBtns, 1);
            grid.Children.Add(captionBtns);

            bar.Child = grid;
            return bar;
        }

        private UIElement BuildSidebar()
        {
            Border sidebar = new Border
            {
                Background = InstallerTheme.BgSidebar,
                BorderBrush = new SolidColorBrush(Color.FromRgb(24, 24, 29)),
                BorderThickness = new Thickness(0, 0, 1, 0),
                Padding = new Thickness(20, 22, 18, 18)
            };

            Grid grid = new Grid();
            grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(28) });
            grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

            // Brand header
            StackPanel brand = new StackPanel();
            brand.Children.Add(InstallerTheme.BuildAppMark(38));
            brand.Children.Add(new TextBlock
            {
                Text = "CrimeCode",
                Foreground = InstallerTheme.TextPrimary,
                FontSize = 16.5,
                FontWeight = FontWeights.SemiBold,
                Margin = new Thickness(0, 12, 0, 2)
            });
            brand.Children.Add(new TextBlock
            {
                Text = "Version " + InstallerEngine.AppVersion + " (64-bit)",
                Foreground = InstallerTheme.TextMuted,
                FontSize = 11.5
            });
            grid.Children.Add(brand);

            // Clean 3-step progress rail
            StackPanel steps = new StackPanel();
            Grid.SetRow(steps, 2);

            string[] titles = _uninstallMode
                ? new[] { "Confirm", "Remove files", "Finish" }
                : new[] { "Options", "Install", "Finish" };

            for (int i = 0; i < 3; i++)
            {
                Grid row = new Grid { Margin = new Thickness(0, 2, 0, 2) };
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(20) });
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

                SolidColorBrush dotBrush = new SolidColorBrush(Color.FromRgb(58, 58, 68));
                _stepDotBrushes[i] = dotBrush;

                Ellipse dot = new Ellipse
                {
                    Width = 8,
                    Height = 8,
                    Fill = dotBrush,
                    HorizontalAlignment = HorizontalAlignment.Left,
                    VerticalAlignment = VerticalAlignment.Center,
                    Margin = new Thickness(2, 0, 0, 0)
                };
                _stepDots[i] = dot;
                row.Children.Add(dot);

                TextBlock lbl = new TextBlock
                {
                    Text = titles[i],
                    FontSize = 12.5,
                    VerticalAlignment = VerticalAlignment.Center
                };
                Grid.SetColumn(lbl, 1);
                _stepLabels[i] = lbl;
                row.Children.Add(lbl);

                steps.Children.Add(row);

                if (i < 2)
                {
                    Border lineTrack = new Border
                    {
                        Width = 1.5,
                        Height = 14,
                        HorizontalAlignment = HorizontalAlignment.Left,
                        Margin = new Thickness(5.2, 2, 0, 2),
                        Background = new SolidColorBrush(Color.FromRgb(28, 28, 35)),
                        ClipToBounds = true
                    };
                    Border lineFill = new Border
                    {
                        Width = 1.5,
                        Height = 0,
                        VerticalAlignment = VerticalAlignment.Top,
                        Background = InstallerTheme.AccentSuccess
                    };
                    lineTrack.Child = lineFill;
                    _stepLines[i] = lineFill;
                    steps.Children.Add(lineTrack);
                }
            }
            grid.Children.Add(steps);

            // Subtle bottom metadata
            StackPanel meta = new StackPanel();
            Grid.SetRow(meta, 4);
            meta.Children.Add(new TextBlock
            {
                Text = "User profile install",
                Foreground = InstallerTheme.TextMuted,
                FontSize = 11
            });
            meta.Children.Add(new TextBlock
            {
                Text = "Windows 10 / 11 x64",
                Foreground = new SolidColorBrush(Color.FromRgb(82, 82, 94)),
                FontSize = 11,
                Margin = new Thickness(0, 2, 0, 0)
            });
            grid.Children.Add(meta);

            sidebar.Child = grid;
            return sidebar;
        }

        private UIElement BuildStage()
        {
            Border stage = new Border
            {
                Background = InstallerTheme.BgWindow,
                Padding = new Thickness(28, 24, 28, 22),
                ClipToBounds = true
            };
            Grid.SetColumn(stage, 1);

            Grid host = new Grid();
            _optionsView = BuildOptionsView();
            _progressView = BuildProgressView();
            _finishView = BuildFinishView();

            _progressView.Visibility = Visibility.Collapsed;
            _finishView.Visibility = Visibility.Collapsed;

            host.Children.Add(_optionsView);
            host.Children.Add(_progressView);
            host.Children.Add(_finishView);

            stage.Child = host;
            return stage;
        }

        private Grid BuildOptionsView()
        {
            Grid g = new Grid();
            g.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            g.RowDefinitions.Add(new RowDefinition { Height = new GridLength(18) });
            g.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            g.RowDefinitions.Add(new RowDefinition { Height = new GridLength(12) });
            g.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            g.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            g.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

            StackPanel header = new StackPanel();
            header.Children.Add(new TextBlock
            {
                Text = _uninstallMode ? "Uninstall CrimeCode" : "Install CrimeCode",
                Foreground = InstallerTheme.TextPrimary,
                FontSize = 20,
                FontWeight = FontWeights.SemiBold
            });
            header.Children.Add(new TextBlock
            {
                Text = _uninstallMode
                    ? "Removes the CrimeCode application, command-line binary, and shortcuts from your account. Local project sessions and settings are preserved."
                    : "Installs the CrimeCode desktop app and CLI tool to your user profile. Administrator permissions are not required.",
                Foreground = InstallerTheme.TextSecondary,
                FontSize = 12.5,
                TextWrapping = TextWrapping.Wrap,
                LineHeight = 18.5,
                Margin = new Thickness(0, 6, 0, 0)
            });
            g.Children.Add(header);

            if (!_uninstallMode)
            {
                Border optsBox = new Border
                {
                    Background = InstallerTheme.BgSurface,
                    BorderBrush = InstallerTheme.BorderSubtle,
                    BorderThickness = new Thickness(1),
                    CornerRadius = new CornerRadius(8),
                    Padding = new Thickness(16, 12, 16, 12)
                };
                Grid.SetRow(optsBox, 2);

                StackPanel opts = new StackPanel();
                _chkDesktop = new CheckBox
                {
                    Style = (Style)Resources["SetupCheckBox"],
                    Content = "Create a desktop shortcut",
                    IsChecked = true
                };
                _chkStartMenu = new CheckBox
                {
                    Style = (Style)Resources["SetupCheckBox"],
                    Content = "Create Start Menu shortcuts",
                    IsChecked = true
                };
                _chkPath = new CheckBox
                {
                    Style = (Style)Resources["SetupCheckBox"],
                    Content = "Add 'crimecode' to PATH",
                    IsChecked = true
                };
                _chkLaunch = new CheckBox
                {
                    Style = (Style)Resources["SetupCheckBox"],
                    Content = "Launch CrimeCode after installation",
                    IsChecked = true
                };

                opts.Children.Add(_chkDesktop);
                opts.Children.Add(_chkStartMenu);
                opts.Children.Add(_chkPath);
                opts.Children.Add(_chkLaunch);
                optsBox.Child = opts;
                g.Children.Add(optsBox);
            }

            // Read-only destination path bar (transparent, practical, no folder picker)
            Border locBox = new Border
            {
                Background = new SolidColorBrush(Color.FromRgb(15, 15, 19)),
                BorderBrush = new SolidColorBrush(Color.FromRgb(28, 28, 35)),
                BorderThickness = new Thickness(1),
                CornerRadius = new CornerRadius(6),
                Padding = new Thickness(12, 8, 12, 8)
            };
            Grid.SetRow(locBox, _uninstallMode ? 2 : 4);

            Grid locGrid = new Grid();
            locGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            locGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            locGrid.Children.Add(new TextBlock
            {
                Text = _uninstallMode ? "Location" : "Install path",
                Foreground = InstallerTheme.TextMuted,
                FontSize = 11.5,
                Margin = new Thickness(0, 0, 12, 0),
                VerticalAlignment = VerticalAlignment.Center
            });

            TextBlock pathVal = new TextBlock
            {
                Text = _targetDir,
                Foreground = InstallerTheme.TextSecondary,
                FontFamily = InstallerTheme.MonoFont,
                FontSize = 11,
                TextTrimming = TextTrimming.CharacterEllipsis,
                ToolTip = _targetDir,
                VerticalAlignment = VerticalAlignment.Center
            };
            Grid.SetColumn(pathVal, 1);
            locGrid.Children.Add(pathVal);
            locBox.Child = locGrid;
            g.Children.Add(locBox);

            // Footer action buttons
            StackPanel actions = new StackPanel
            {
                Orientation = Orientation.Horizontal,
                HorizontalAlignment = HorizontalAlignment.Right
            };
            Grid.SetRow(actions, 6);

            Button cancelBtn = new Button
            {
                Style = (Style)Resources["SecondaryButton"],
                Content = "Cancel",
                Margin = new Thickness(0, 0, 8, 0)
            };
            cancelBtn.Click += (s, e) => RequestClose();
            actions.Children.Add(cancelBtn);

            _installBtn = new Button
            {
                Style = (Style)Resources[_uninstallMode ? "DangerButton" : "PrimaryButton"],
                Content = _uninstallMode ? "Uninstall" : "Install"
            };
            _installBtn.Click += OnStartClicked;
            actions.Children.Add(_installBtn);

            g.Children.Add(actions);
            return g;
        }

        private Grid BuildProgressView()
        {
            Grid g = new Grid();
            g.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            g.RowDefinitions.Add(new RowDefinition { Height = new GridLength(18) });
            g.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            g.RowDefinitions.Add(new RowDefinition { Height = new GridLength(10) });
            g.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            g.RowDefinitions.Add(new RowDefinition { Height = new GridLength(14) });
            g.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            g.RowDefinitions.Add(new RowDefinition { Height = new GridLength(8) });
            g.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

            // Header + Percentage
            Grid top = new Grid();
            top.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            top.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            _progressTitle = new TextBlock
            {
                Text = _uninstallMode ? "Uninstalling CrimeCode..." : "Installing CrimeCode...",
                Foreground = InstallerTheme.TextPrimary,
                FontSize = 19,
                FontWeight = FontWeights.SemiBold,
                VerticalAlignment = VerticalAlignment.Bottom
            };
            top.Children.Add(_progressTitle);

            _progressPercentText = new TextBlock
            {
                Text = "0%",
                Foreground = InstallerTheme.TextPrimary,
                FontFamily = InstallerTheme.MonoFont,
                FontSize = 15,
                FontWeight = FontWeights.SemiBold,
                VerticalAlignment = VerticalAlignment.Bottom
            };
            Grid.SetColumn(_progressPercentText, 1);
            top.Children.Add(_progressPercentText);
            g.Children.Add(top);

            // Clean 6px progress bar with subtle moving sheen
            _progressBarTrack = new Border
            {
                Height = 6,
                CornerRadius = new CornerRadius(3),
                Background = new SolidColorBrush(Color.FromRgb(26, 26, 33)),
                ClipToBounds = true
            };
            Grid.SetRow(_progressBarTrack, 2);

            _progressBarFill = new Border
            {
                HorizontalAlignment = HorizontalAlignment.Left,
                Width = 0,
                CornerRadius = new CornerRadius(3),
                ClipToBounds = true,
                Background = _uninstallMode ? InstallerTheme.AccentDanger : InstallerTheme.AccentLight
            };

            _shimmerTx = new TranslateTransform(-120, 0);
            LinearGradientBrush sheen = new LinearGradientBrush
            {
                StartPoint = new Point(0, 0),
                EndPoint = new Point(1, 0)
            };
            sheen.GradientStops.Add(new GradientStop(Color.FromArgb(0, 255, 255, 255), 0.0));
            sheen.GradientStops.Add(new GradientStop(Color.FromArgb(90, 255, 255, 255), 0.5));
            sheen.GradientStops.Add(new GradientStop(Color.FromArgb(0, 255, 255, 255), 1.0));
            sheen.Freeze();

            Border sheenBar = new Border
            {
                Width = 100,
                HorizontalAlignment = HorizontalAlignment.Left,
                Background = sheen,
                RenderTransform = _shimmerTx
            };
            _progressBarFill.Child = sheenBar;
            _progressBarTrack.Child = _progressBarFill;
            g.Children.Add(_progressBarTrack);

            // Current file + MB counter row
            Grid statusRow = new Grid();
            Grid.SetRow(statusRow, 4);
            statusRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            statusRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            _progressFileText = new TextBlock
            {
                Text = "Preparing files...",
                Foreground = InstallerTheme.TextSecondary,
                FontFamily = InstallerTheme.MonoFont,
                FontSize = 11,
                TextTrimming = TextTrimming.CharacterEllipsis,
                Margin = new Thickness(0, 0, 12, 0)
            };
            statusRow.Children.Add(_progressFileText);

            _progressBytesText = new TextBlock
            {
                Text = "",
                Foreground = InstallerTheme.TextMuted,
                FontFamily = InstallerTheme.MonoFont,
                FontSize = 11
            };
            Grid.SetColumn(_progressBytesText, 1);
            statusRow.Children.Add(_progressBytesText);
            g.Children.Add(statusRow);

            // Collapsible "Show details" button
            _detailsToggleBtn = new Button
            {
                Style = (Style)Resources["GhostToggleButton"],
                Content = "▸ Show details",
                HorizontalAlignment = HorizontalAlignment.Left
            };
            _detailsToggleBtn.Click += OnToggleDetails;
            Grid.SetRow(_detailsToggleBtn, 6);
            g.Children.Add(_detailsToggleBtn);

            // Expandable log box (collapsed smoothly by default)
            _detailsLogContainer = new Border
            {
                Height = 0,
                Opacity = 0.0,
                VerticalAlignment = VerticalAlignment.Top,
                Background = InstallerTheme.BgLog,
                BorderBrush = InstallerTheme.BorderSubtle,
                BorderThickness = new Thickness(1),
                CornerRadius = new CornerRadius(6),
                Padding = new Thickness(10, 8, 10, 8),
                ClipToBounds = true
            };
            Grid.SetRow(_detailsLogContainer, 8);

            _consoleLogBox = new TextBox
            {
                Background = Brushes.Transparent,
                Foreground = new SolidColorBrush(Color.FromRgb(144, 144, 158)),
                BorderThickness = new Thickness(0),
                FontFamily = InstallerTheme.MonoFont,
                FontSize = 10.5,
                IsReadOnly = true,
                TextWrapping = TextWrapping.NoWrap,
                VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
                HorizontalScrollBarVisibility = ScrollBarVisibility.Hidden
            };
            _detailsLogContainer.Child = _consoleLogBox;
            g.Children.Add(_detailsLogContainer);

            return g;
        }

        private void OnToggleDetails(object sender, RoutedEventArgs e)
        {
            _detailsExpanded = !_detailsExpanded;
            _detailsToggleBtn.Content = _detailsExpanded ? "▾ Hide details" : "▸ Show details";

            CubicEase ease = new CubicEase { EasingMode = EasingMode.EaseOut };
            TimeSpan dur = TimeSpan.FromMilliseconds(190);

            _detailsLogContainer.BeginAnimation(
                FrameworkElement.HeightProperty,
                new DoubleAnimation(_detailsExpanded ? 190.0 : 0.0, dur) { EasingFunction = ease });
            _detailsLogContainer.BeginAnimation(
                UIElement.OpacityProperty,
                new DoubleAnimation(_detailsExpanded ? 1.0 : 0.0, dur) { EasingFunction = ease });

            if (_detailsExpanded)
                _consoleLogBox.ScrollToEnd();
        }

        private Grid BuildFinishView()
        {
            Grid g = new Grid();
            g.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            g.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

            StackPanel center = new StackPanel
            {
                VerticalAlignment = VerticalAlignment.Center
            };

            _finishCheckPath = new WpfPath
            {
                Data = Geometry.Parse("M 5,12.5 L 10.2,17.8 L 20.5,6.5"),
                Stroke = InstallerTheme.AccentSuccess,
                StrokeThickness = 2.2,
                StrokeDashArray = new DoubleCollection(new double[] { 28, 28 }),
                StrokeDashOffset = 28,
                StrokeStartLineCap = PenLineCap.Round,
                StrokeEndLineCap = PenLineCap.Round,
                StrokeLineJoin = PenLineJoin.Round,
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
                Width = 24,
                Height = 24
            };

            Border checkCircle = new Border
            {
                Width = 44,
                Height = 44,
                CornerRadius = new CornerRadius(22),
                Background = new SolidColorBrush(Color.FromRgb(15, 32, 25)),
                BorderBrush = new SolidColorBrush(Color.FromRgb(24, 92, 66)),
                BorderThickness = new Thickness(1),
                HorizontalAlignment = HorizontalAlignment.Left,
                Margin = new Thickness(0, 0, 0, 16),
                Child = _finishCheckPath
            };
            center.Children.Add(checkCircle);

            _finishTitle = new TextBlock
            {
                Text = _uninstallMode ? "CrimeCode uninstalled" : "Installation complete",
                Foreground = InstallerTheme.TextPrimary,
                FontSize = 20,
                FontWeight = FontWeights.SemiBold
            };
            center.Children.Add(_finishTitle);

            _finishSubtitle = new TextBlock
            {
                Text = _uninstallMode
                    ? "CrimeCode and its shortcuts have been removed from your system."
                    : "CrimeCode is ready to use. Open it from the Start Menu, your desktop shortcut, or run 'crimecode' in any terminal.",
                Foreground = InstallerTheme.TextSecondary,
                FontSize = 12.5,
                TextWrapping = TextWrapping.Wrap,
                LineHeight = 18.5,
                Margin = new Thickness(0, 6, 0, 0)
            };
            center.Children.Add(_finishSubtitle);

            _autoLaunchingNote = new TextBlock
            {
                Text = "Starting CrimeCode...",
                Foreground = InstallerTheme.TextMuted,
                FontSize = 12,
                Margin = new Thickness(0, 14, 0, 0),
                Visibility = Visibility.Collapsed
            };
            center.Children.Add(_autoLaunchingNote);

            g.Children.Add(center);

            _finishButtons = new StackPanel
            {
                Orientation = Orientation.Horizontal,
                HorizontalAlignment = HorizontalAlignment.Right
            };
            Grid.SetRow(_finishButtons, 1);

            Button closeBtn = new Button
            {
                Style = (Style)Resources["SecondaryButton"],
                Content = "Close",
                Margin = new Thickness(0, 0, _uninstallMode ? 0 : 8, 0)
            };
            closeBtn.Click += (s, e) => CloseSmoothly();
            _finishButtons.Children.Add(closeBtn);

            if (!_uninstallMode)
            {
                Button launchBtn = new Button
                {
                    Style = (Style)Resources["PrimaryButton"],
                    Content = "Launch CrimeCode"
                };
                launchBtn.Click += (s, e) =>
                {
                    try
                    {
                        InstallerEngine.LaunchInstalledApp(_targetDir);
                    }
                    catch (Exception ex)
                    {
                        MessageBox.Show(this, "Could not start CrimeCode:\n" + ex.Message,
                            "CrimeCode Setup", MessageBoxButton.OK, MessageBoxImage.Warning);
                    }
                    CloseSmoothly();
                };
                _finishButtons.Children.Add(launchBtn);
            }

            g.Children.Add(_finishButtons);
            return g;
        }

        private void SwitchView(Grid target)
        {
            if (target == null || target == _activeView) return;

            Grid previous = _activeView;
            _activeView = target;

            if (previous != null)
            {
                TranslateTransform prevTx = new TranslateTransform(0, 0);
                previous.RenderTransform = prevTx;

                CubicEase easeIn = new CubicEase { EasingMode = EasingMode.EaseIn };
                TimeSpan outDur = TimeSpan.FromMilliseconds(140);

                DoubleAnimation fadeOut = new DoubleAnimation(1.0, 0.0, outDur) { EasingFunction = easeIn };
                fadeOut.Completed += (s, e) =>
                {
                    if (_activeView != previous)
                        previous.Visibility = Visibility.Collapsed;
                };

                previous.BeginAnimation(UIElement.OpacityProperty, fadeOut);
                prevTx.BeginAnimation(TranslateTransform.XProperty, new DoubleAnimation(0.0, -16.0, outDur) { EasingFunction = easeIn });
            }

            TranslateTransform nextTx = new TranslateTransform(18, 0);
            target.RenderTransform = nextTx;
            target.Opacity = 0.0;
            target.Visibility = Visibility.Visible;

            CubicEase easeOut = new CubicEase { EasingMode = EasingMode.EaseOut };
            TimeSpan begin = TimeSpan.FromMilliseconds(70);
            TimeSpan inDur = TimeSpan.FromMilliseconds(210);

            target.BeginAnimation(UIElement.OpacityProperty, new DoubleAnimation(0.0, 1.0, inDur) { BeginTime = begin, EasingFunction = easeOut });
            nextTx.BeginAnimation(TranslateTransform.XProperty, new DoubleAnimation(18.0, 0.0, inDur) { BeginTime = begin, EasingFunction = easeOut });
        }

        private void SetStep(int stepIndex, bool animate)
        {
            if (stepIndex == _currentStep && animate) return;
            _currentStep = stepIndex;

            TimeSpan dur = TimeSpan.FromMilliseconds(animate ? 180 : 1);

            for (int i = 0; i < 3; i++)
            {
                Color dotColor;
                if (i < stepIndex)
                {
                    dotColor = InstallerTheme.AccentSuccessColor;
                    _stepLabels[i].Foreground = InstallerTheme.TextSecondary;
                    _stepLabels[i].FontWeight = FontWeights.Normal;
                }
                else if (i == stepIndex)
                {
                    dotColor = InstallerTheme.TextPrimaryColor;
                    _stepLabels[i].Foreground = InstallerTheme.TextPrimary;
                    _stepLabels[i].FontWeight = FontWeights.SemiBold;
                }
                else
                {
                    dotColor = Color.FromRgb(58, 58, 68);
                    _stepLabels[i].Foreground = InstallerTheme.TextMuted;
                    _stepLabels[i].FontWeight = FontWeights.Normal;
                }

                if (animate)
                    _stepDotBrushes[i].BeginAnimation(SolidColorBrush.ColorProperty, new ColorAnimation(dotColor, dur));
                else
                    _stepDotBrushes[i].Color = dotColor;

                if (i < 2)
                {
                    double h = i < stepIndex ? 14.0 : 0.0;
                    if (animate)
                    {
                        _stepLines[i].BeginAnimation(
                            FrameworkElement.HeightProperty,
                            new DoubleAnimation(h, TimeSpan.FromMilliseconds(200))
                            {
                                EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut }
                            });
                    }
                    else
                    {
                        _stepLines[i].Height = h;
                    }
                }
            }
        }

        private async void OnStartClicked(object sender, RoutedEventArgs e)
        {
            if (_isWorking) return;

            _isWorking = true;
            _targetPercent = 0;
            _shownPercent = 0;
            _progressPercentText.Text = "0%";
            _progressBytesText.Text = "";
            _progressBarFill.BeginAnimation(FrameworkElement.WidthProperty, null);
            _progressBarFill.Width = 0;

            SwitchView(_progressView);
            SetStep(1, true);

            _cts = new CancellationTokenSource();
            bool launchAfter = !_uninstallMode && _chkLaunch != null && _chkLaunch.IsChecked == true;

            InstallOptions opts = new InstallOptions
            {
                InstallDir = _targetDir,
                CreateDesktopShortcut = _chkDesktop != null && _chkDesktop.IsChecked == true,
                CreateStartMenuShortcuts = _chkStartMenu != null && _chkStartMenu.IsChecked == true,
                AddToUserPath = _chkPath != null && _chkPath.IsChecked == true,
                LaunchAfterInstall = launchAfter
            };

            try
            {
                if (_uninstallMode)
                {
                    await InstallerEngine.RunUninstallAsync(_targetDir, OnWorkerProgress);
                }
                else
                {
                    await InstallerEngine.RunInstallAsync(opts, OnWorkerProgress, _cts.Token);
                }

                _targetPercent = 100;
                _isWorking = false;
                SetStep(2, true);

                _autoLaunchingNote.Visibility = launchAfter ? Visibility.Visible : Visibility.Collapsed;
                _finishButtons.Visibility = launchAfter ? Visibility.Collapsed : Visibility.Visible;

                SwitchView(_finishView);

                // Animate checkmark stroke cleanly
                _finishCheckPath.StrokeDashOffset = 28;
                _finishCheckPath.BeginAnimation(
                    WpfPath.StrokeDashOffsetProperty,
                    new DoubleAnimation(28, 0, TimeSpan.FromMilliseconds(280))
                    {
                        BeginTime = TimeSpan.FromMilliseconds(110),
                        EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut }
                    });

                if (launchAfter)
                {
                    await Task.Delay(750);
                    try
                    {
                        InstallerEngine.LaunchInstalledApp(_targetDir);
                        CloseSmoothly();
                    }
                    catch
                    {
                        _autoLaunchingNote.Visibility = Visibility.Collapsed;
                        _finishButtons.Visibility = Visibility.Visible;
                    }
                }
            }
            catch (Exception ex)
            {
                _isWorking = false;
                MessageBox.Show(this,
                    (_uninstallMode ? "Uninstall failed:\n\n" : "Installation failed:\n\n") + ex.Message,
                    "CrimeCode Setup",
                    MessageBoxButton.OK,
                    MessageBoxImage.Error);
                SwitchView(_optionsView);
                SetStep(0, true);
            }
        }

        private void OnWorkerProgress(InstallProgress p)
        {
            Dispatcher.BeginInvoke(new Action(() =>
            {
                if (!string.IsNullOrEmpty(p.Headline))
                    _progressTitle.Text = p.Headline;
                if (!string.IsNullOrEmpty(p.Detail))
                    _progressFileText.Text = p.Detail;

                if (p.TotalBytes > 0)
                {
                    _progressBytesText.Text = string.Format(
                        "{0} / {1}",
                        InstallerEngine.FormatBytes(p.ExtractedBytes),
                        InstallerEngine.FormatBytes(p.TotalBytes));
                }

                _targetPercent = Math.Max(0.0, Math.Min(100.0, p.Percent));

                double trackW = Math.Max(0.0, _progressBarTrack.ActualWidth);
                double fillW = trackW * (_targetPercent / 100.0);
                _progressBarFill.BeginAnimation(
                    FrameworkElement.WidthProperty,
                    new DoubleAnimation(fillW, TimeSpan.FromMilliseconds(140))
                    {
                        EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut }
                    });

                if (!string.IsNullOrEmpty(p.LogLine))
                {
                    _logBuffer.AppendLine(p.LogLine);
                    _consoleLogBox.Text = _logBuffer.ToString();
                    if (_detailsExpanded)
                        _consoleLogBox.ScrollToEnd();
                }
            }), DispatcherPriority.Render);
        }

        private void CloseSmoothly()
        {
            if (_isClosing) return;
            _isClosing = true;

            CubicEase ease = new CubicEase { EasingMode = EasingMode.EaseIn };
            TimeSpan dur = TimeSpan.FromMilliseconds(140);

            DoubleAnimation fade = new DoubleAnimation(0.0, dur) { EasingFunction = ease };
            DoubleAnimation scale = new DoubleAnimation(0.985, dur) { EasingFunction = ease };
            fade.Completed += (s, e) => Close();

            _outerShell.BeginAnimation(UIElement.OpacityProperty, fade);
            _shellScale.BeginAnimation(ScaleTransform.ScaleXProperty, scale);
            _shellScale.BeginAnimation(ScaleTransform.ScaleYProperty, scale);
        }

        private void RequestClose()
        {
            if (_isWorking)
            {
                MessageBoxResult res = MessageBox.Show(
                    this,
                    "Installation is in progress. Cancel and exit?",
                    "CrimeCode Setup",
                    MessageBoxButton.YesNo,
                    MessageBoxImage.Question);
                if (res != MessageBoxResult.Yes) return;
                if (_cts != null) _cts.Cancel();
                Close();
                return;
            }
            CloseSmoothly();
        }
    }
}
