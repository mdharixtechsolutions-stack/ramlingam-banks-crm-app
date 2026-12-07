import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pledge360_mobile/main.dart';
import 'package:pledge360_mobile/services/api_service.dart';

void main() {
  test('ApiService points to rlbankers production API', () {
    expect(ApiService.baseUrl, 'https://rlbankers.harixtechsolutions.com/api');
  });

  testWidgets('Pledge360App boots cleanly with Ramalingam Bankers splash', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(const Pledge360App());
    await tester.pump();
    expect(find.text('RAMALINGAM BANKERS'), findsOneWidget);
    expect(find.text('PLEDGE360'), findsNothing);
  });

  testWidgets('LoginScreen shows Ramalingam Bankers and Thanjavur branch only', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: LoginScreen(
          api: ApiService(),
          onLoginSuccess: (_) {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('RAMALINGAM BANKERS'), findsOneWidget);
    expect(find.text('Thanjavur (LOC-TNJ-01)'), findsOneWidget);
    expect(find.textContaining('T. Nagar'), findsNothing);
    expect(find.textContaining('Anna Nagar'), findsNothing);
    expect(find.textContaining('Tambaram'), findsNothing);
    expect(find.text('PLEDGE360'), findsNothing);
  });

  testWidgets('LoginScreen validates empty credentials', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: LoginScreen(
          api: ApiService(),
          onLoginSuccess: (_) {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Sign In to Workspace'));
    await tester.pump();

    expect(find.text('Please enter username and password.'), findsOneWidget);
  });
}
